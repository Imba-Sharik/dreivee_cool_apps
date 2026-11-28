"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { AudioLines, Check, ChevronRight, CircleAlert, FileText, LoaderCircle, Mic, RotateCcw, Square } from "lucide-react";
import { useAskVoiceAssistant } from "@/shared/api/generated/hooks/useAskVoiceAssistant";
import { Button } from "@/shared/ui/button";

const MIME_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
const steps = [
  { label: "Запись", icon: Mic },
  { label: "Распознавание", icon: AudioLines },
  { label: "Ответ", icon: FileText },
];

export function VoiceRecorder({ apiOrigin, children }: { apiOrigin: string; children: ReactNode }) {
  const recorder = useRef<MediaRecorder | null>(null);
  const rings = useRef<HTMLDivElement>(null);
  const levelMeter = useRef<HTMLMeterElement>(null);
  const mounted = useRef(false);
  const [phase, setPhase] = useState<"idle" | "starting" | "recording">("idle");
  const [error, setError] = useState("");
  const { mutate, reset, data, isPending, error: uploadError } = useAskVoiceAssistant({
    client: { baseURL: apiOrigin },
    mutation: { retry: false, networkMode: "always" },
  });
  const status = uploadError?.response?.status;
  const message = error || (uploadError && (
    status === 413 ? "Запись слишком большая. Запишите фразу покороче." :
    status === 429 ? "Слишком много запросов. Попробуйте через минуту." :
    "Не удалось распознать запись. Попробуйте ещё раз."
  ));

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

  useEffect(() => {
    const stream = recorder.current?.stream;
    const meter = levelMeter.current;
    const art = rings.current;
    if (phase !== "recording" || !stream || !meter || !window.AudioContext) return;

    let context: AudioContext | undefined;
    let timer: number | undefined;
    try {
      context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      void context.resume().catch(() => {});
      timer = window.setInterval(() => {
        if (context?.state !== "running") return;
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        // Map mean-square power from -60 to -6 dBFS onto the visible meter.
        const db = 10 * Math.log10(Math.max(energy / samples.length, 1e-6));
        meter.value = Math.round(100 * Math.min(1, Math.max(0, (db + 60) / 54)));
        meter.hidden = false;
        art?.style.setProperty("--voice-level", String(meter.value / 100));
      }, 80);
    } catch {
      // Recording can continue when the browser cannot initialise the level meter.
    }
    return () => {
      window.clearInterval(timer);
      art?.style.removeProperty("--voice-level");
      if (context && context.state !== "closed") void context.close().catch(() => {});
    };
  }, [phase]);

  function sendRecording(chunks: Blob[], mimeType: string) {
    setPhase("idle");
    const format = mimeType.split(";")[0];
    const extension = format === "audio/mp4" ? "m4a" : format === "audio/ogg" ? "ogg" : "webm";
    const audio = new File(chunks, `recording.${extension}`, { type: mimeType });
    if (!audio.size) {
      setError("Запись пуста. Попробуйте ещё раз.");
      return;
    }
    mutate({ data: { audio } });
  }

  async function startRecording() {
    setError("");
    reset();
    if (!window.isSecureContext) {
      setError("Откройте демо по HTTPS или на localhost, чтобы включить микрофон.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Этот браузер не поддерживает запись. Откройте демо в другом браузере.");
      return;
    }
    const mimeType = MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setError("Формат записи не поддерживается. Попробуйте другой браузер.");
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
        sendRecording(chunks, active.mimeType);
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

  const recording = phase === "recording";
  const busy = phase === "starting" || isPending;
  const currentStep = data ? 2 : isPending || uploadError ? 1 : recording || error ? 0 : -1;
  const ActionIcon = busy ? LoaderCircle : recording ? Square : message ? RotateCcw : Mic;
  const action = isPending ? "Готовим ответ…" : phase === "starting" ? "Открываем микрофон…" :
    recording ? "Отправить запись" : message ? "Попробовать снова" : data ? "Записать ещё" : "Начать запись";
  const hint = isPending ? "Запись отправлена. Ждём ответ помощника." : phase === "starting" ? "Разрешите браузеру доступ к микрофону." :
    recording ? "Когда закончите говорить, нажмите «Отправить запись»." :
    !message && !data ? "Задайте вопрос голосом, чтобы получить ответ помощника." : "";

  function toggleRecording() {
    if (busy) return;
    if (recording) {
      if (recorder.current?.state === "recording") recorder.current.stop();
    } else {
      void startRecording();
    }
  }

  return (
    <section className="drive-panel" aria-labelledby="drive-title">
      <div className="drive-hero">
        <div className="hero-copy">
          <p>Стенд голосового помощника водителя</p>
          <h1 id="drive-title">Drive<br /><span>Assistant</span></h1>
        </div>
        <div ref={rings} className="sound-art" data-active={phase !== "idle"}>
          <button className="sound-core" type="button" disabled={busy} onClick={toggleRecording}
            aria-label={busy ? action : recording ? "Завершить голосовую запись" : "Включить микрофон"} title={action}>
            {recording ? <Square aria-hidden="true" /> : <AudioLines aria-hidden="true" />}
          </button>
        </div>
      </div>
      {children}
      <section aria-labelledby="voice-heading" className="voice-panel">
        <div className="voice-toolbar">
          <h2 id="voice-heading" className="text-2xl font-medium sm:text-3xl">Голосовой помощник</h2>
          <Button type="button" disabled={busy} className="voice-action" data-recording={recording}
            onClick={toggleRecording}>
            <ActionIcon aria-hidden="true" className={busy ? "motion-safe:animate-spin" : recording ? "fill-current" : ""} />
            {action}
          </Button>
        </div>
        <ol aria-label="Этапы голосового запроса" className="voice-steps">
          {steps.map(({ label, icon }, index) => {
            const failed = index === currentStep && Boolean(message);
            const Icon = failed ? CircleAlert : index < currentStep ? Check : icon;
            return (
              <li key={label} aria-current={index === currentStep ? "step" : undefined}
                data-state={failed ? "failed" : index < currentStep ? "done" : index === currentStep ? "current" : "next"}>
                <span className="voice-step"><Icon size={14} aria-hidden="true" />{label}</span>
                {index < steps.length - 1 && <ChevronRight size={13} aria-hidden="true" className="voice-chevron" />}
              </li>
            );
          })}
        </ol>
        {recording && <div className="voice-level">
          <span id="voice-level-label">Уровень микрофона</span>
          <meter ref={levelMeter} hidden aria-labelledby="voice-level-label" min={0} max={100} />
        </div>}
        <div role="status" aria-atomic="true">
          {hint && <p className="voice-hint">{hint}</p>}
          {data && <div className="voice-transcript">
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><FileText size={14} aria-hidden="true" />Ответ помощника</span>
            <p className="mt-2 text-lg leading-relaxed">{data.transcript}</p>
          </div>}
        </div>
        {message && <p role="alert" className="voice-error"><CircleAlert size={17} aria-hidden="true" />{message}</p>}
      </section>
    </section>
  );
}
