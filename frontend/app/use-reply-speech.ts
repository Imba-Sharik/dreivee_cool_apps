"use client";

import { type RefObject, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { playSpeech, prepareSpeechPlayer, StaleSpeech, SynthesisError, type SynthesisMilestone } from "./play-speech";
import type { VoiceTiming } from "./voice-timing";
import type { DemoLogEntryWriter } from "./demo-log";
import preloadClips from "../public/voice/preload.json";
import preparedReplies from "../public/voice/mode-replies.json";
import { scheduleWaitCue } from "./wait-cue";

function trackSpeechLevel(audio: HTMLAudioElement, context: AudioContext | null, workspace: HTMLElement | null) {
  const player = audio as HTMLAudioElement & { captureStream?: () => MediaStream };
  if (!workspace) return;
  const fallback = () => {
    workspace.dataset.speechPlaying = "true";
    const clear = () => {
      delete workspace.dataset.speechPlaying;
      audio.removeEventListener("pause", clear);
      audio.removeEventListener("ended", clear);
    };
    audio.addEventListener("pause", clear);
    audio.addEventListener("ended", clear);
    return clear;
  };
  if (!context || context.state !== "running" || !player.captureStream) return fallback();

  let stream: MediaStream | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let analyser: AnalyserNode;
  try {
    // Measure a copy so the original playback path works even without Web Audio.
    stream = player.captureStream();
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
  } catch {
    source?.disconnect();
    stream?.getTracks().forEach(track => track.stop());
    return fallback();
  }

  const samples = new Uint8Array(analyser.fftSize);
  let frame: number;
  const update = () => {
    analyser.getByteTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
    const rms = audio.paused || audio.ended ? 0 : Math.sqrt(sum / samples.length);
    workspace.style.setProperty("--speech-level", String(Math.max(0, Math.min(1, (rms - .012) * 8))));
    frame = requestAnimationFrame(update);
  };
  frame = requestAnimationFrame(update);
  return () => {
    cancelAnimationFrame(frame);
    source?.disconnect();
    analyser.disconnect();
    stream?.getTracks().forEach(track => track.stop());
    workspace.style.removeProperty("--speech-level");
  };
}

export function useReplySpeech(apiOrigin: string, workspace: RefObject<HTMLElement | null>,
  recommendationCurrent: (id: string) => boolean, duplex: boolean) {
  const duplexEnabled = useEffectEvent(() => duplex);
  const playingText = useRef("");
  const current = useRef<AbortController | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const warmed = useRef(false);
  const cueContext = useRef<AudioContext | null>(null);
  const cancelCue = useRef<(() => void) | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [mobilePlayback, setMobilePlayback] = useState(false);
  const [speechError, setSpeechError] = useState("");

  const unlock = useCallback(() => {
    prepareSpeechPlayer(player.current ??= new Audio());
    try {
      if (typeof AudioContext !== "undefined") {
        const context = cueContext.current ??= new AudioContext();
        void context.resume().catch(() => {});
      }
    } catch {
      // Manual recording remains available when Web Audio is unavailable.
    }
  }, []);

  const stop = useCallback(() => {
    playingText.current = "";
    cancelCue.current?.();
    cancelCue.current = null;
    current.current?.abort();
    current.current = null;
    setSpeaking(false);
    setSpeechError("");
  }, []);
  useEffect(() => () => {
    cancelCue.current?.();
    void cueContext.current?.close().catch(() => {});
    current.current?.abort();
    player.current?.pause();
  }, []);
  useEffect(() => {
    const hide = () => { if (document.hidden) cancelCue.current?.(); };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);
  useEffect(() => {
    const firstGesture = () => { if (!current.current) unlock(); };
    window.addEventListener("click", firstGesture, { once: true, capture: true });
    return () => window.removeEventListener("click", firstGesture, true);
  }, [unlock]);

  function prepare() {
    stop();
    unlock();
    if (!warmed.current) {
      warmed.current = true;
      for (const url of preloadClips) {
        void fetch(url, { cache: "force-cache", priority: "low" }).catch(() => {});
      }
    }
  }

  function waitingCue(timing?: VoiceTiming, delay?: number) {
    const context = cueContext.current;
    if (!context || document.hidden || current.current) return;
    cancelCue.current?.();
    const cancel = scheduleWaitCue(context, () => timing?.cueStarted(), delay);
    cancelCue.current = cancel;
    return () => {
      if (cancelCue.current === cancel) {
        cancel();
        cancelCue.current = null;
      }
    };
  }

  async function play(text: string, remainder?: Promise<string>, timing?: VoiceTiming, clipUrl?: string,
    timeoutMs?: number, log: DemoLogEntryWriter | undefined = timing?.log,
    beforePlay?: (signal: AbortSignal) => Promise<boolean>) {
    stop();
    const controller = new AbortController();
    const { signal } = controller;
    current.current = controller;
    if (!beforePlay) setSpeaking(true);
    let started = false;
    const playbackRequested = performance.now();
    const ttsPhases: Partial<Record<SynthesisMilestone, number>> = {};
    const observe = log ? (stage: SynthesisMilestone) => {
      ttsPhases[stage] ??= Math.round(performance.now() - playbackRequested);
    } : undefined;
    let freshnessRecorded = false;
    let stopMeter: (() => void) | undefined;
    signal.addEventListener("abort", () => stopMeter?.(), { once: true });
    const timeout = timeoutMs === undefined ? undefined : window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
        // Commit the conversation mode before choosing the mobile audio route.
        await Promise.resolve();
        signal.throwIfAborted();
        flushSync(() => setMobilePlayback(true));
        const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
        const previousType = session?.type;
        const route = duplexEnabled() ? "play-and-record" : "playback";
        signal.addEventListener("abort", () => {
          if (session && previousType && session.type === route) {
            try { session.type = previousType; } catch { /* Browser manages the route. */ }
          }
          setMobilePlayback(false);
        }, { once: true });
        if (session) {
          try { session.type = route; } catch { /* Browser manages the route. */ }
        }
      }
      const audio = player.current ??= new Audio();
      const validate = () => {
        const order = log?.recommendationOrder();
        if (order && !recommendationCurrent(order)) {
          log?.freshness(false);
          throw new StaleSpeech();
        }
      };
      // Each synthesis request accepts up to 1000 characters.
      async function speak(part: string, partIndex: number, previous?: Promise<void>, clip?: string) {
        signal.throwIfAborted();
        const chunks = part.match(/[\s\S]{1,1000}(?:\s+|$)|[\s\S]{1,1000}/gu) ?? [];
        for (const [chunkIndex, chunk] of chunks.entries()) {
          const spoken = chunk.trim();
          let playbackStart: number | undefined;
          await playSpeech(audio, apiOrigin, spoken, controller, previous, source => {
            started = true;
            playbackStart = performance.timeOrigin + performance.now();
            if (!freshnessRecorded && log?.recommendationOrder()) {
              freshnessRecorded = true;
              log.freshness(true);
            }
            playingText.current = spoken;
            stopMeter?.();
            stopMeter = trackSpeechLevel(audio, cueContext.current, workspace.current);
            if (beforePlay) setSpeaking(true);
            timing?.finish("playing", source);
          }, chunks.length === 1 ? clip : undefined, beforePlay, validate, observe);
          if (playbackStart !== undefined) log?.spoken(spoken, playbackStart, `${partIndex}:${chunkIndex}`);
        }
      }
      if (!clipUrl && !remainder && !beforePlay) {
        const { passenger_confirmed, auto_offer_enabled, trip_started, order_selected, bid_limit,
          waiting_for_minimum, waiting_for_passenger } = preparedReplies;
        const prefix = [passenger_confirmed, auto_offer_enabled, trip_started, order_selected, bid_limit,
          waiting_for_minimum].find(clip => text.startsWith(clip.text + " "));
        if (prefix) {
          const first = speak(prefix.text, 0, undefined, prefix.url);
          await Promise.all([first, speak(text.slice(prefix.text.length).trim(), 1, first)]);
          if (started) log?.playback("completed", ttsPhases);
          return started;
        }
        const suffix = " " + waiting_for_passenger.text;
        if (/^(?:Откликнулась за|Предложила|Отклик на|Ставка на) /u.test(text) && text.endsWith(suffix)) {
          const first = speak(waiting_for_passenger.text, 0, undefined, waiting_for_passenger.url);
          const confirmation = text.slice(0, -suffix.length).replace(/^Откликнулась за /u, "Отклик за ");
          await Promise.all([first, speak(confirmation, 1, first)]);
          if (started) log?.playback("completed", ttsPhases);
          return started;
        }
      }
      const first = speak(text, 0, undefined, clipUrl);
      // Fetch the continuation while the first phrase plays. Preserve playback order.
      await Promise.all([first, remainder?.then(tail => speak(tail, 1, first))]);
      if (started) log?.playback("completed", ttsPhases);
    } catch (error) {
      if (started || ttsPhases.request !== undefined) {
        log?.playback(signal.aborted || error instanceof StaleSpeech ? "interrupted" : "failed", ttsPhases);
      }
      timing?.finish(signal.aborted || error instanceof StaleSpeech ? "cancelled" :
        error instanceof DOMException && error.name === "NotAllowedError" ? "audio_blocked" : "audio_error");
      if (!signal.aborted && !(error instanceof StaleSpeech)) {
        setSpeechError(error instanceof DOMException && error.name === "NotAllowedError"
          ? "Браузер заблокировал звук. В чате нажмите «Прослушать ответ»."
          : error instanceof SynthesisError ? "Сервис озвучки недоступен. Ответ есть в чате."
          : "Не удалось воспроизвести ответ. Повторите в чате.");
      }
    } finally {
      window.clearTimeout(timeout);
      controller.abort();
      if (current.current === controller) {
        playingText.current = "";
        current.current = null;
        setSpeaking(false);
      }
    }
    return started;
  }

  return { prepare, play, stop, waitingCue, speaking, playingText, mobilePlayback, speechError, audioContext: cueContext };
}
