"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/shared/ui/button";

const MIME_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export function VoiceRecorder({ apiOrigin }: { apiOrigin: string }) {
  const recorder = useRef<MediaRecorder | null>(null);
  const mounted = useRef(false);
  const [phase, setPhase] = useState<"idle" | "starting" | "recording" | "sending">("idle");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const active = recorder.current;
      if (active) {
        active.onstop = null;
        if (active.state !== "inactive") active.stop();
        active.stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  async function sendRecording(chunks: Blob[], mimeType: string) {
    setPhase("sending");
    try {
      const format = mimeType.split(";")[0];
      const extension = format === "audio/mp4" ? "m4a" : format === "audio/ogg" ? "ogg" : "webm";
      const recording = new Blob(chunks, { type: mimeType });
      if (!recording.size) throw new Error("Запись пуста. Попробуйте ещё раз.");
      const data = new FormData();
      data.append("audio", recording, `recording.${extension}`);
      const response = await fetch(`${apiOrigin}/api/voice/transcribe/`, { method: "POST", body: data });
      if (!response.ok) {
        if (response.status === 413) throw new Error("Запись слишком большая.");
        if (response.status === 429) throw new Error("Слишком много запросов. Попробуйте через минуту.");
        throw new Error("Не удалось распознать запись. Попробуйте ещё раз.");
      }
      const result: { transcript: string } = await response.json();
      setTranscript(result.transcript);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ошибка отправки записи.");
    } finally {
      setPhase("idle");
    }
  }

  async function startRecording() {
    setError("");
    setTranscript("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Для записи нужен браузер с поддержкой микрофона и HTTPS или localhost.");
      return;
    }
    const mimeType = MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setError("Браузер не поддерживает доступные форматы записи.");
      return;
    }
    setPhase("starting");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const active = new MediaRecorder(stream, { mimeType });
      const chunks: Blob[] = [];
      active.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      active.onstop = () => {
        active.stream.getTracks().forEach((track) => track.stop());
        recorder.current = null;
        void sendRecording(chunks, active.mimeType);
      };
      active.onerror = () => {
        active.onstop = null;
        active.stream.getTracks().forEach((track) => track.stop());
        recorder.current = null;
        setError("Запись прервалась. Попробуйте ещё раз.");
        setPhase("idle");
      };
      active.start();
      recorder.current = active;
      setPhase("recording");
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      setError("Не удалось открыть микрофон. Проверьте разрешение браузера.");
      setPhase("idle");
    }
  }

  return (
    <section className="space-y-3 border-t border-border pt-4">
      <h2 className="text-xl font-semibold">Распознавание речи</h2>
      {phase === "recording" ? (
        <Button type="button" onClick={() => {
          const active = recorder.current;
          if (active?.state === "recording") active.stop();
        }}>Остановить и распознать</Button>
      ) : (
        <Button type="button" onClick={startRecording} disabled={phase !== "idle"}>
          {phase === "sending" ? "Распознаю…" : phase === "starting" ? "Открываю микрофон…" : "Начать запись"}
        </Button>
      )}
      <div role="status">{transcript && <p>{transcript}</p>}</div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
