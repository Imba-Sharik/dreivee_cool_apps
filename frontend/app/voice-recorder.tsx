"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { CircleDollarSign } from "lucide-react";
import { BannerAvatar } from "./banner-avatar";
import { useTranscribeVoice } from "@/shared/api/generated/hooks/useTranscribeVoice";
import { transcribeVoice } from "@/shared/api/generated/clients/transcribeVoice";
import { DriverChat, type VoiceView, useConversation } from "./driver-chat";
import { useReplySpeech } from "./use-reply-speech";
import { useVoiceInput } from "./use-voice-input";
import { useWakePhrase } from "./use-wake-phrase";
import { useWakePhrase as useVoskWakePhrase } from "./use-vosk-wake-phrase";
import { startVoiceTiming } from "./voice-timing";
import type { VoiceTiming } from "./voice-timing";
import { endsConversation, farewell, farewellClip, waitForFarewell } from "./conversation-end";
import { DriverOrders, useDemoRide, type ReplaySession } from "./demo-order";
import greetings from "../public/voice/greetings.json";
import { createLogEntry, startDemoLog, type LogDetails } from "./demo-log";

export function VoiceRecorder({ apiOrigin, replaySession }: { apiOrigin: string; replaySession?: ReplaySession }) {
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const replay = replaySession?.state.replay;
    startDemoLog(replay && replaySession ? { ...replay, session: replaySession.session } : undefined);
  }, [replaySession]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const shell = workspace.current?.closest<HTMLElement>(".drive-shell");
    if (!viewport || !shell) return;
    // Some mobile keyboards shrink only the visual viewport.
    const resize = () => {
      if (viewport.scale === 1) shell.style.setProperty("--visible-height", `${viewport.height}px`);
    };
    resize();
    viewport.addEventListener("resize", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      shell.style.removeProperty("--visible-height");
    };
  }, []);
  const [view, setView] = useState<VoiceView>("chat");
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [endingConversation, setEndingConversation] = useState(false);
  const greetingIndex = useRef(0);
  const ride = useDemoRide(apiOrigin, replaySession);
  useEffect(() => {
    if (!ride.demand) return;
    setAssistantOpen(false);
    setView(current => current === "transcript" ? "voice" : current);
  }, [ride.demand?.sequence]);
  const session = useRef(0);
  useEffect(() => () => { session.current++; }, []);
  const { mutateAsync, reset, isPending, error: uploadError } = useTranscribeVoice({
    client: { baseURL: apiOrigin },
    mutation: { retry: false, networkMode: "always" },
  });
  const active = view !== "chat";
  const { speaking, speechError, prepare, play, stop, waitingCue, audioContext } = useReplySpeech(apiOrigin);
  const conversation = useConversation(ride, apiOrigin, session, active, play, stop, waitingCue, finishVoiceConversation);
  const listening = active && !muted && !endingConversation;
  useEffect(() => {
    if (listening) void fetch(apiOrigin + "/api/voice/warmup/", { method: "POST" }).catch(() => {});
  }, [apiOrigin, listening]);
  const [waitingForEarly, setWaitingForEarly] = useState(false);
  const processing = isPending || waitingForEarly || endingConversation ||
    conversation.turns.some(turn => turn.reply === undefined);
  const wakePhrase = useWakePhrase(active || processing || speaking, () => {
    setAssistantOpen(false);
    startMapVoice();
  });
  const mode = ride.earnings;
  const stopping = useRef(false);
  const stepPending = useRef(false);
  const [retry, setRetry] = useState(0);
  const [stopPending, setStopPending] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const [announcements, setAnnouncements] = useState<{text: string; url?: string; details?: LogDetails}[]>([]);
  const sayNext = useEffectEvent(({ text, url, details }: typeof announcements[number]) => {
    const log = createLogEntry(crypto.randomUUID(), undefined, details);
    void play(text, undefined, undefined, url, undefined, log);
  });
  useEffect(() => {
    if (active && !speaking && !processing && announcements.length) {
      sayNext(announcements[0]);
      setAnnouncements(previous => previous.slice(1));
    }
  }, [active, speaking, processing, announcements]);
  useEffect(() => {
    if (!mode?.enabled) {
      setAnnouncements([]);
      setStopRequested(false);
    }
  }, [mode?.enabled]);
  function report(result: {answer: string; tts_text?: string; audio_url?: string; log_details?: LogDetails}) {
    const text = result.tts_text || result.answer;
    conversation.announce(result.answer, text, result.audio_url);
    if (active) setAnnouncements(previous => [...previous, { text, url: result.audio_url, details: result.log_details }]);
  }
  const hasMode = Boolean(mode?.enabled || mode?.configuring);
  const panelOpen = active || assistantOpen;
  const offeredOnWay = ride.drive?.phase === "offered" ? ride.drive.orderId : undefined;
  const canAdvance = ride.stage === "offer" && Boolean(mode?.offer ||
    (panelOpen && mode?.enabled && !stopRequested && ride.visibleOrders.length && (!ride.drive || offeredOnWay)));
  const runStep = useEffectEvent(async () => {
    if (!canAdvance || processing || stopping.current || stepPending.current) return;
    stepPending.current = true;
    const id = session.current;
    try {
      const result = await ride.command({ action: "earnings_step", order: offeredOnWay });
      if (result?.answer && id === session.current && !stopping.current && panelOpen) report(result);
    } finally {
      stepPending.current = false;
      setRetry(value => value + 1);
    }
  });
  useEffect(() => {
    if (!canAdvance || processing || stopPending) return;
    const timer = window.setTimeout(() => void runStep(), ride.error ? 5000 : mode?.offer ? 2200 : 650);
    return () => window.clearTimeout(timer);
  }, [canAdvance, ride.revision, offeredOnWay, processing, stopPending, retry, mode?.offer?.order, mode?.offer?.price, ride.error]);

  async function disableMode(announce: boolean) {
    if (stopping.current) return;
    stopping.current = true;
    setStopRequested(true);
    setStopPending(true);
    const id = session.current;
    try {
      const result = await ride.command({ action: "earnings_stop" });
      if (result) setStopRequested(false);
      if (announce && result && id === session.current) {
        const text = result.tts_text || result.answer;
        conversation.announce(result.answer, text, result.audio_url);
        if (active) void play(text, undefined, undefined, result.audio_url);
      }
    } finally {
      stopping.current = false;
      setStopPending(false);
    }
  }
  function toggleEarnings() {
    if (hasMode) {
      void disableMode(true);
      return;
    }
    void conversation.send("Включи режим заработка");
  }
  const earningsLabel = mode?.configuring ? "Отменить настройку режима заработка" :
    mode?.enabled ? "Выключить режим заработка" : "Включить режим заработка";
  const earningsControl = <button type="button" className="earnings-toggle" disabled={stopPending || (!hasMode && processing)}
    aria-label={earningsLabel} title={earningsLabel} aria-pressed={mode?.configuring ? "mixed" : Boolean(mode?.enabled)}
    onClick={toggleEarnings}>
    <CircleDollarSign size={19} aria-hidden="true">
      {!mode?.enabled && <path d="M2 2l20 20" />}
    </CircleDollarSign>
  </button>;
  const input = useVoiceInput(listening, processing || speaking, workspace, async (audio, speechEnd, source, early) => {
    const id = session.current;
    const context = ride.context();
    async function dispatch(transcript: string, timing: VoiceTiming) {
      if (id !== session.current) return timing.finish("cancelled");
      timing.log.command(transcript);
      if (!endsConversation(transcript)) {
        void conversation.send(transcript, context, timing);
        return;
      }
      await finishVoiceConversation(timing);
    }
    if (early) {
      setWaitingForEarly(true);
      const result = await early;
      setWaitingForEarly(false);
      if (id !== session.current) return;
      if (result) {
        const timing = startVoiceTiming(apiOrigin, speechEnd, source, result.upload);
        timing.recognized(result.reply.stt_latency_ms, result.received);
        void dispatch(result.reply.transcript, timing);
        return;
      }
    }
    const timing = startVoiceTiming(apiOrigin, speechEnd, source);
    void mutateAsync({ data: { audio } }).then(result => {
      timing.recognized(result.stt_latency_ms);
      void dispatch(result.transcript, timing);
    }, () => timing.finish("stt_error"));
  }, message => {
    setError(message);
    setMuted(true);
  }, (audio, signal) => transcribeVoice({ audio }, { baseURL: apiOrigin, signal }),
  audioContext);
  const status = uploadError?.response?.status;
  const message = error || (uploadError && (
    status === 413 ? "Запись слишком большая. Запишите фразу покороче." :
    status === 429 ? "Слишком много запросов. Попробуйте через минуту." :
    "Не удалось распознать запись. Попробуйте ещё раз."
  ));
  const voiceStatus = isPending ? "Распознаю речь…" : speaking ? "Отвечаю" : processing ? "Готовлю ответ…" :
    muted ? "Микрофон выключен" : input.manual ? "Скажите команду и нажмите «Отправить»" :
      input.connected ? "Слушаю вас" : "Включаем микрофон…";
  const avatarState = !active ? "idle" : speaking ? "speaking" : isPending ? "transcribing" : processing ? "thinking" :
    listening && input.connected ? "listening" : "idle";

  function toggleMic() {
    setError("");
    if (uploadError) reset();
    setMuted(value => !value);
  }

  function changeView(next: VoiceView) {
    if (next === "chat") {
      session.current++;
      setEndingConversation(false);
      setAnnouncements([]);
      if (hasMode || processing) void disableMode(false);
      stop();
      reset();
      setError("");
    }
    if (view === "chat" && next === "voice") {
      prepare();
      setMuted(false);
    }
    setView(next);
  }

  function closeAssistant(source: "control" | "voice" = "control") {
    changeView("chat");
    setAssistantOpen(false);
    if (source === "control") {
      requestAnimationFrame(() => workspace.current?.querySelector<HTMLButtonElement>(".assistant-entry")?.focus({ preventScroll: true }));
    }
  }

  function startMapVoice() {
    changeView("voice");
    const greeting = greetings[greetingIndex.current];
    greetingIndex.current = (greetingIndex.current + 1) % greetings.length;
    void play(greeting.text, undefined, undefined, greeting.url, 2500);
  }

  const voskWake = useVoskWakePhrase(active || assistantOpen || speaking || processing, startMapVoice);

  async function finishVoiceConversation(timing?: VoiceTiming) {
    const id = session.current;
    setEndingConversation(true);
    timing?.answerReady();
    try {
      await waitForFarewell(() => play(farewell, undefined, timing, farewellClip));
    } finally {
      if (id === session.current) closeAssistant("voice");
    }
  }

  return (
    <div ref={workspace} className="demo-workspace">
      <svg width="0" height="0" className="absolute pointer-events-none" aria-hidden="true" focusable="false">
        <defs>
          <radialGradient id="drive-avatar-light" cx="36%" cy="30%" r="83%">
            <stop stopColor="#c1f67e" />
            <stop offset="55%" stopColor="var(--apple-green)" />
            <stop offset="100%" stopColor="#6db52c" />
          </radialGradient>
        </defs>
      </svg>
      <section className="drive-panel" aria-labelledby="drive-title">
        <div className="drive-hero">
          <div className="hero-copy">
            <p>Стенд голосового помощника водителя</p>
            <h1 id="drive-title">Drive<br /><span>Assistant</span></h1>
          </div>
          <div className="sound-art" aria-hidden="true">
            <BannerAvatar />
          </div>
        </div>
      </section>
      <div className="demo-device">
        <div className="demo-device-screen">
          <div className="demo-device-top" aria-hidden="true"><span className="demo-device-island" /></div>
          <div className="orders-screen" hidden={assistantOpen}>
            <DriverOrders key={ride.stage === "offer" ? (ride.visibleOrders.length ? "offers" : "empty") : ride.order.id}
              ride={ride} startVoice={startMapVoice} endVoice={() => changeView("chat")} wakePhrase={voskWake}
              mapVoice={active && !assistantOpen ? {
                status: message || speechError || (conversation.turns.at(-1)?.failed && !processing ? "Не удалось получить ответ" :
                  mode?.enabled ? `Режим заработка включён · ${voiceStatus}` : mode?.suggested_fare ? `От какой суммы? Советую ${mode.suggested_fare} ₽` :
                  mode?.configuring ? "Автоотклики на паузе · уточните условия" : voiceStatus),
                avatarState, muted, toggleMic, manual: input.manual, finishPhrase: input.finishPhrase, earningsControl,
              } : null}
              openChat={() => { changeView(active ? "transcript" : "chat"); setAssistantOpen(true); }} />
          </div>
          {assistantOpen && <DriverChat {...conversation} earningsControl={earningsControl} play={(text, url) => { prepare(); void play(text, undefined, undefined, url); }} avatarState={avatarState} view={view} changeView={changeView} muted={muted} toggleMic={toggleMic}
            backToOrders={() => closeAssistant()}
            connected={input.connected} manual={input.manual} finishPhrase={input.finishPhrase} transcribing={isPending}
            recordingError={message || ""} speaking={speaking} voiceStatus={voiceStatus} speechError={speechError} />}
          <div className="demo-device-bottom" aria-hidden="true" />
        </div>
      </div>
      <div>
        {!voskWake.available && <>
        {wakePhrase.mode === "off" && <button type="button" disabled={wakePhrase.busy || active} onClick={() => {
          prepare();
          void wakePhrase.enable();
        }}>Включить голосовой вызов</button>}
        {wakePhrase.mode === "install" && <button type="button" disabled={wakePhrase.busy || active}
          onClick={() => void wakePhrase.install()}>Установить русский пакет распознавания</button>}
        {wakePhrase.mode === "offer-online" && <>
          <p>В онлайн-режиме браузер может отправлять звук своему сервису распознавания.</p>
          <button type="button" disabled={active} onClick={wakePhrase.enableOnline}>Разрешить онлайн-режим</button>
          <button type="button" onClick={wakePhrase.disable}>Оставить запуск кнопкой</button>
        </>}
        {(wakePhrase.mode === "local" || wakePhrase.mode === "online") && <>
          <p role="status">{wakePhrase.capturing ? "Слушаю фразу «Привет, Драйви»." : "Голосовой вызов: ожидание микрофона."}</p>
          {wakePhrase.lastHeard && !active && <p>Распознано: «{wakePhrase.lastHeard}»</p>}
          {wakePhrase.mode === "local" && !active && <button type="button" onClick={wakePhrase.offerOnline}>
            Попробовать онлайн-распознавание
          </button>}
          <button type="button" onClick={wakePhrase.disable}>Выключить голосовой вызов</button>
        </>}
        {wakePhrase.message && <p role="status">{wakePhrase.message}</p>}
        </>}
      </div>
      {ride.error && <p role="alert">{ride.error}</p>}
    </div>
  );
}
