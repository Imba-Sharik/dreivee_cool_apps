"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { playSpeech, prepareSpeechPlayer, SynthesisError } from "./play-speech";
import type { VoiceTiming } from "./voice-timing";
import type { DemoLogEntryWriter } from "./demo-log";
import preloadClips from "../public/voice/preload.json";
import { scheduleWaitCue } from "./wait-cue";

export function useReplySpeech(apiOrigin: string) {
  const current = useRef<AbortController | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const warmed = useRef(false);
  const cueContext = useRef<AudioContext | null>(null);
  const cancelCue = useRef<(() => void) | null>(null);
  const [speaking, setSpeaking] = useState(false);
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
    const timeout = timeoutMs === undefined ? undefined : window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const audio = player.current ??= new Audio();
      // Each synthesis request accepts up to 1000 characters.
      async function speak(part: string, previous?: Promise<void>, clip?: string) {
        signal.throwIfAborted();
        const chunks = part.match(/[\s\S]{1,1000}(?:\s+|$)|[\s\S]{1,1000}/gu) ?? [];
        for (const chunk of chunks) {
          const spoken = chunk.trim();
          await playSpeech(audio, apiOrigin, spoken, controller, previous, source => {
            started = true;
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

  return { prepare, play, stop, waitingCue, speaking, speechError, audioContext: cueContext };
}
