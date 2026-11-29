"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { playSpeech, prepareSpeechPlayer, SynthesisError } from "./play-speech";
import type { VoiceTiming } from "./voice-timing";

export function useReplySpeech(apiOrigin: string) {
  const current = useRef<AbortController | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [speechError, setSpeechError] = useState("");

  const stop = useCallback(() => {
    current.current?.abort();
    current.current = null;
    setSpeaking(false);
    setSpeechError("");
  }, []);
  useEffect(() => () => {
    current.current?.abort();
    player.current?.pause();
  }, []);

  function prepare() {
    stop();
    prepareSpeechPlayer(player.current ??= new Audio());
  }

  async function play(text: string, remainder?: Promise<string>, timing?: VoiceTiming) {
    stop();
    const controller = new AbortController();
    const { signal } = controller;
    current.current = controller;
    setSpeaking(true);
    try {
      const audio = player.current ??= new Audio();
      // Each synthesis request accepts up to 1000 characters.
      async function speak(part: string, previous?: Promise<void>) {
        signal.throwIfAborted();
        const chunks = part.match(/[\s\S]{1,1000}(?:\s+|$)|[\s\S]{1,1000}/gu) ?? [];
        for (const chunk of chunks) {
          await playSpeech(audio, apiOrigin, chunk.trim(), controller, previous, () => timing?.finish("playing"));
        }
      }
      const first = speak(text);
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
      controller.abort();
      if (current.current === controller) {
        current.current = null;
        setSpeaking(false);
      }
    }
  }

  return { prepare, play, stop, speaking, speechError };
}
