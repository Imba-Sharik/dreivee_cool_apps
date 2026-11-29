"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { playSpeech } from "./play-speech";

export function useReplySpeech(apiOrigin: string) {
  const current = useRef<AbortController | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [speechError, setSpeechError] = useState(false);

  const stop = useCallback(() => {
    current.current?.abort();
    current.current = null;
    setSpeaking(false);
    setSpeechError(false);
  }, []);
  useEffect(() => () => current.current?.abort(), []);

  async function play(text: string, remainder?: Promise<string>) {
    stop();
    const controller = new AbortController();
    const { signal } = controller;
    current.current = controller;
    setSpeaking(true);
    try {
      // Each synthesis request accepts up to 1000 characters.
      async function speak(part: string, previous?: Promise<void>) {
        signal.throwIfAborted();
        const chunks = part.match(/[\s\S]{1,1000}(?:\s+|$)|[\s\S]{1,1000}/gu) ?? [];
        for (const chunk of chunks) {
          await playSpeech(apiOrigin, chunk.trim(), controller, previous);
        }
      }
      const first = speak(text);
      // Fetch the continuation while the first phrase plays. Preserve playback order.
      await Promise.all([first, remainder?.then(tail => speak(tail, first))]);
    } catch {
      if (!signal.aborted) setSpeechError(true);
    } finally {
      controller.abort();
      if (current.current === controller) {
        current.current = null;
        setSpeaking(false);
      }
    }
  }

  return { play, stop, speaking, speechError };
}
