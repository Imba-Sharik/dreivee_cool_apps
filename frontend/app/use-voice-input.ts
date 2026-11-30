"use client";

import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import type { VoiceTranscript } from "@/shared/api/generated/types";
import { createEarlyTranscription, earlySilenceMs } from "./early-transcription";
import { withWebmDuration } from "./webm-duration";

const formats = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
type EarlyResult = { reply: VoiceTranscript; upload: number; received: number };

export function useVoiceInput(enabled: boolean, waiting: boolean, workspaceRef: RefObject<HTMLDivElement | null>,
  onAudio: (audio: File, speechEnd: number, source: "vad" | "manual", early?: Promise<EarlyResult | undefined>) => void,
  onFailure: (message: string) => void,
  onEarlyAudio: (audio: File, signal: AbortSignal) => Promise<VoiceTranscript>,
  sharedAudioContext?: RefObject<AudioContext | null>) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [manual, setManual] = useState(false);
  const [visible, setVisible] = useState(true);
  const finish = useRef<(() => void) | null>(null);
  const fail = useEffectEvent(onFailure);
  const submit = useEffectEvent(onAudio);
  const requestEarly = useEffectEvent(onEarlyAudio);

  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  // Own the device for the session. Each utterance gets a recorder on the same track.
  useEffect(() => {
    if (!enabled || !visible || document.hidden) return;
    let closed = false;
    let acquired: MediaStream | undefined;
    const disconnected = () => fail("Микрофон отключён. Подключите его и включите запись.");
    let retryTimer: number | undefined;
    async function connect(retried = false) {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        fail("Запись недоступна. Откройте демо по HTTPS или используйте текст.");
        return;
      }
      try {
        acquired = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (closed) {
          acquired.getTracks().forEach(track => track.stop());
          return;
        }
        acquired.getAudioTracks().forEach(track => track.addEventListener("ended", disconnected));
        setStream(acquired);
      } catch (error) {
        if (closed) return;
        if (!retried && error instanceof DOMException && error.name === "NotReadableError") {
          retryTimer = window.setTimeout(() => { void connect(true); }, 250);
          return;
        }
        fail("Проверьте доступ к микрофону и включите его ещё раз.");
      }
    }
    // Avoid opening the device twice during React's development mount check.
    const timer = window.setTimeout(connect, 0);
    return () => {
      closed = true;
      window.clearTimeout(timer);
      window.clearTimeout(retryTimer);
      acquired?.getTracks().forEach(track => {
        track.removeEventListener("ended", disconnected);
        track.stop();
      });
      setStream(null);
    };
  }, [enabled, visible]);

  useEffect(() => {
    if (!enabled || !visible || !stream?.active || waiting) return;
    const mimeType = formats.find(format => MediaRecorder.isTypeSupported(format));
    if (!mimeType) {
      fail("Браузер не поддерживает формат записи. Попробуйте другой браузер.");
      return;
    }
    const workspace = workspaceRef.current;
    let recorder: MediaRecorder;
    let chunks: Blob[] = [];
    let hasSpeech = false;
    let loudSamples = 0;
    let lastVoice = 0;
    let manualEnd: number | undefined;
    let started = performance.now();
    const useEarly = mimeType.startsWith("audio/webm") &&
      new URLSearchParams(window.location.search).get("early_stt") === "1";
    const early = createEarlyTranscription<EarlyResult>();
    let requestedEarly = false;
    let flushAt: number | undefined;
    let disposed = false;
    const extension = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
    const recording = () => new File(chunks, `recording.${extension}`, { type: mimeType });
    try {
      recorder = new MediaRecorder(stream, { mimeType });
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
        if (flushAt === undefined) return;
        const send = flushAt === lastVoice && recorder.state === "recording" && event.data.size > 0;
        flushAt = undefined;
        if (send) {
          const audio = recording();
          const duration = performance.now() - started;
          early.start(async signal => {
            const uploadable = await withWebmDuration(audio, duration);
            signal.throwIfAborted();
            const upload = performance.now();
            const reply = await requestEarly(uploadable, signal);
            return { reply, upload, received: performance.now() };
          });
        }
      };
      recorder.onstop = async () => {
        if (hasSpeech) {
          const audio = recording();
          if (audio.size) {
            const uploadable = await withWebmDuration(audio, performance.now() - started);
            if (!disposed) submit(uploadable, manualEnd ?? lastVoice, manualEnd === undefined ? "vad" : "manual", early.take());
          }
          else fail("Запись пуста. Включите микрофон и попробуйте ещё раз.");
        } else {
          // Bound silent buffers without releasing the device or posting silence.
          chunks = [];
          loudSamples = 0;
          started = performance.now();
          recorder.start();
        }
      };
      recorder.onerror = () => fail("Запись прервалась. Включите микрофон ещё раз.");
      recorder.start();
    } catch {
      fail("Не удалось начать запись. Проверьте микрофон.");
      return;
    }
    finish.current = () => {
      if (recorder.state !== "recording") return;
      hasSpeech = true;
      manualEnd = performance.now();
      early.cancel();
      recorder.stop();
    };
    let context: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    let onAudioState: (() => void) | undefined;
    let timer: number | undefined;
    setManual(true);
    try {
      const audioContext = sharedAudioContext?.current ?? new AudioContext();
      context = audioContext;
      const meter = audioContext.createAnalyser();
      analyser = meter;
      meter.fftSize = 1024;
      source = audioContext.createMediaStreamSource(stream);
      source.connect(meter);
      const samples = new Float32Array(meter.fftSize);
      const updateDetection = () => setManual(audioContext.state !== "running");
      onAudioState = updateDetection;
      audioContext.addEventListener("statechange", updateDetection);
      updateDetection();
      void audioContext.resume().catch(() => {});
      timer = window.setInterval(() => {
        if (recorder.state !== "recording" || audioContext.state !== "running") return;
        meter.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        const db = 10 * Math.log10(Math.max(energy / samples.length, 1e-6));
        workspace?.style.setProperty("--voice-level", String(Math.min(1, Math.max(0, (db + 60) / 54))));
        const now = performance.now();
        loudSamples = db > -42 ? loudSamples + 1 : 0;
        if (loudSamples >= 2 || (hasSpeech && loudSamples > 0)) {
          hasSpeech = true;
          lastVoice = now;
          if (requestedEarly) early.cancel();
        }
        const silence = now - lastVoice;
        if (hasSpeech ? silence >= early.silenceMs(result => result.reply.fast_end === true) ||
          now - started >= 45000 : now - started >= 30000) {
          recorder.stop();
        } else if (useEarly && hasSpeech && !requestedEarly && silence >= earlySilenceMs) {
          requestedEarly = true;
          flushAt = lastVoice;
          recorder.requestData();
        }
      }, 80);
    } catch {
      // The explicit send action remains available without Web Audio.
    }
    return () => {
      disposed = true;
      recorder.onstop = null;
      early.cancel();
      recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
      finish.current = null;
      window.clearInterval(timer);
      workspace?.style.removeProperty("--voice-level");
      source?.disconnect();
      analyser?.disconnect();
      if (context) {
        if (onAudioState) context.removeEventListener("statechange", onAudioState);
        if (context !== sharedAudioContext?.current) void context.close().catch(() => {});
      }
    };
  }, [enabled, visible, stream, waiting, workspaceRef, sharedAudioContext]);

  return { connected: Boolean(stream?.active), manual: manual && enabled && !waiting && Boolean(stream?.active),
    finishPhrase: () => finish.current?.() };
}
