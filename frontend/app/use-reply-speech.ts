"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { synthesizeVoice } from "@/shared/api/generated/clients/synthesizeVoice";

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
        const blob = await synthesizeVoice({ text: chunk.trim() }, { baseURL: apiOrigin, responseType: "blob", signal });
        if (signal.aborted) return;
        const url = URL.createObjectURL(blob);
        const audio = new Audio();
        try {
          await new Promise<void>((resolve, reject) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
            audio.onended = () => resolve();
            audio.onerror = () => reject(new Error("Audio playback failed"));
            audio.src = url;
            audio.play().catch(reject);
          });
        } finally {
          audio.pause();
          URL.revokeObjectURL(url);
        }
        if (signal.aborted) return;
      }
    } catch {
      if (!signal.aborted) setSpeechError(true);
    } finally {
      if (current.current === controller) {
        current.current = null;
        setSpeaking(false);
      }
    }
  }

  return { play, stop, speaking, speechError };
}
