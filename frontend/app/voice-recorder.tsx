"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { CircleDollarSign } from "lucide-react";
import { BannerAvatar } from "./banner-avatar";
import { useTranscribeVoice } from "@/shared/api/generated/hooks/useTranscribeVoice";
import { DriverChat, type VoiceView, useConversation } from "./driver-chat";
import { useReplySpeech } from "./use-reply-speech";
import { useVoiceInput } from "./use-voice-input";
import { startVoiceTiming } from "./voice-timing";
import { DriverOrders, useDemoRide } from "./demo-order";

export function VoiceRecorder({ apiOrigin }: { apiOrigin: string }) {
  const workspace = useRef<HTMLDivElement>(null);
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
  const ride = useDemoRide(apiOrigin);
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
  const { speaking, speechError, prepare, play, stop } = useReplySpeech(apiOrigin);
  const conversation = useConversation(ride, apiOrigin, session, active, play, stop);
  const listening = active && !muted;
  const processing = isPending || conversation.turns.some(turn => turn.reply === undefined);
  const mode = ride.earnings;
  const stopping = useRef(false);
  const stepPending = useRef(false);
  const [retry, setRetry] = useState(0);
  const [stopPending, setStopPending] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const [announcements, setAnnouncements] = useState<{text: string; url?: string}[]>([]);
  const sayNext = useEffectEvent(({ text, url }: typeof announcements[number]) => { void play(text, undefined, undefined, url); });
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
  function report(result: {answer: string; tts_text?: string; audio_url?: string}) {
    const text = result.tts_text || result.answer;
    conversation.announce(result.answer, text, result.audio_url);
    if (active) setAnnouncements(previous => [...previous, { text, url: result.audio_url }]);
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
  }, [canAdvance, ride.revision, offeredOnWay, processing, stopPending, retry, mode?.offer, ride.error]);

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
  const input = useVoiceInput(listening, processing || speaking, workspace, (audio, speechEnd, source) => {
    const id = session.current;
    const context = ride.context();
    const timing = startVoiceTiming(apiOrigin, speechEnd, source);
    void mutateAsync({ data: { audio } }).then(result => {
      timing.recognized(result.stt_latency_ms);
      if (id === session.current) void conversation.send(result.transcript, context, timing);
      else timing.finish("cancelled");
    }, () => timing.finish("stt_error"));
  }, message => {
    setError(message);
    setMuted(true);
  });
  const status = uploadError?.response?.status;
  const message = error || (uploadError && (
    status === 413 ? "Запись слишком большая. Запишите фразу покороче." :
    status === 429 ? "Слишком много запросов. Попробуйте через минуту." :
    "Не удалось распознать запись. Попробуйте ещё раз."
  ));
  const voiceStatus = isPending ? "Распознаю речь…" : speaking ? "Отвечаю" : processing ? "Готовлю ответ…" :
    muted ? "Микрофон выключен" : input.connected ? "Слушаю вас" : "Включаем микрофон…";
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
      <div className="orders-screen" hidden={assistantOpen}>
        <DriverOrders key={ride.stage === "offer" ? (ride.visibleOrders.length ? "offers" : "empty") : ride.order.id}
          ride={ride} startVoice={() => changeView("voice")} endVoice={() => changeView("chat")}
          mapVoice={active && !assistantOpen ? {
            status: message || speechError || (conversation.turns.at(-1)?.failed && !processing ? "Не удалось получить ответ" :
              mode?.enabled ? `Режим заработка включён · ${voiceStatus}` : mode?.suggested_fare ? `От какой суммы? Советую ${mode.suggested_fare} ₽` :
              mode?.configuring ? "Автоотклики на паузе · уточните условия" : voiceStatus),
            avatarState, muted, toggleMic, manual: input.manual, finishPhrase: input.finishPhrase, earningsControl,
          } : null}
          openChat={() => { changeView(active ? "transcript" : "chat"); setAssistantOpen(true); }} />
      </div>
      {assistantOpen && <DriverChat {...conversation} earningsControl={earningsControl} play={(text, url) => { prepare(); void play(text, undefined, undefined, url); }} avatarState={avatarState} view={view} changeView={changeView} muted={muted} toggleMic={toggleMic}
        backToOrders={() => {
          changeView("chat");
          setAssistantOpen(false);
          requestAnimationFrame(() => workspace.current?.querySelector<HTMLButtonElement>(".assistant-entry")?.focus({ preventScroll: true }));
        }}
        connected={input.connected} manual={input.manual} finishPhrase={input.finishPhrase} transcribing={isPending}
        recordingError={message || ""} speaking={speaking} voiceStatus={voiceStatus} speechError={speechError} />}
      {ride.error && <p role="alert">{ride.error}</p>}
    </div>
  );
}
