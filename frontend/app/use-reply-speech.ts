"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { playSpeech, prepareSpeechPlayer, SynthesisError } from "./play-speech";
import type { VoiceTiming } from "./voice-timing";
import type { DemoLogEntryWriter } from "./demo-log";
import preloadClips from "../public/voice/preload.json";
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

export function useReplySpeech(apiOrigin: string, workspace: RefObject<HTMLElement | null>) {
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
    let stopMeter: (() => void) | undefined;
    signal.addEventListener("abort", () => stopMeter?.(), { once: true });
    const timeout = timeoutMs === undefined ? undefined : window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
        // Leave any calling React effect before synchronously releasing both microphone hooks.
        await Promise.resolve();
        signal.throwIfAborted();
        flushSync(() => setMobilePlayback(true));
        const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
        const previousType = session?.type;
        signal.addEventListener("abort", () => {
          if (session && previousType && session.type === "playback") {
            try { session.type = previousType; } catch { /* Browser manages the route. */ }
          }
          setMobilePlayback(false);
        }, { once: true });
        if (session) {
          try { session.type = "playback"; } catch { /* Releasing the microphone still allows media playback. */ }
        }
      }
      const audio = player.current ??= new Audio();
      // Each synthesis request accepts up to 1000 characters.
      async function speak(part: string, previous?: Promise<void>, clip?: string) {
        signal.throwIfAborted();
        const chunks = part.match(/[\s\S]{1,1000}(?:\s+|$)|[\s\S]{1,1000}/gu) ?? [];
        for (const chunk of chunks) {
          const spoken = chunk.trim();
          await playSpeech(audio, apiOrigin, spoken, controller, previous, source => {
            started = true;
            stopMeter?.();
            stopMeter = trackSpeechLevel(audio, cueContext.current, workspace.current);
            if (beforePlay) setSpeaking(true);
            log?.spoken(spoken);
            timing?.finish("playing", source);
          }, chunks.length === 1 ? clip : undefined, beforePlay);
        }
      }
      const first = speak(text, undefined, clipUrl);
      // Fetch the continuation while the first phrase plays. Preserve playback order.
      await Promise.all([first, remainder?.then(tail => speak(tail, first))]);
    } catch (error) {
      timing?.finish(signal.aborted ? "cancelled" :
        error instanceof DOMException && error.name === "NotAllowedError" ? "audio_blocked" : "audio_error");
      if (!signal.aborted) {
        setSpeechError(error instanceof DOMException && error.name === "NotAllowedError"
          ? "Браузер заблокировал звук. В чате нажмите «Прослушать ответ»."
          : error instanceof SynthesisError ? "Сервис озвучки недоступен. Ответ есть в чате."
          : "Не удалось воспроизвести ответ. Повторите в чате.");
      }
    } finally {
      window.clearTimeout(timeout);
      controller.abort();
      if (current.current === controller) {
        current.current = null;
        setSpeaking(false);
      }
    }
    return started;
  }

  return { prepare, play, stop, waitingCue, speaking, mobilePlayback, speechError, audioContext: cueContext };
}
