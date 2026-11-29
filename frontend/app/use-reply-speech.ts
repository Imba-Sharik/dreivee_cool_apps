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

  async function play(text: string) {
    stop();
    const controller = new AbortController();
    const { signal } = controller;
    current.current = controller;
    setSpeaking(true);
    try {
      // Each synthesis request accepts up to 1000 characters.
      const chunks = text.match(/[\s\S]{1,1000}(?:\s+|$)|[\s\S]{1,1000}/gu) ?? [];
      for (const chunk of chunks) {
        await playSpeech(apiOrigin, chunk.trim(), controller);
      }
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
