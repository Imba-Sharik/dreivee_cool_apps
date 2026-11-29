"use client";

import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";

const formats = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export function useVoiceInput(enabled: boolean, waiting: boolean, workspaceRef: RefObject<HTMLDivElement | null>,
  onAudio: (audio: File, speechEnd: number, source: "vad" | "manual") => void, onFailure: (message: string) => void) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [manual, setManual] = useState(false);
  const [visible, setVisible] = useState(true);
  const finish = useRef<(() => void) | null>(null);
  const fail = useEffectEvent(onFailure);
  const submit = useEffectEvent(onAudio);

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
    async function connect() {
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
      } catch {
        if (!closed) fail("Проверьте доступ к микрофону и включите его ещё раз.");
      }
    }
    // Avoid opening the device twice during React's development mount check.
    const timer = window.setTimeout(connect, 0);
    return () => {
      closed = true;
      window.clearTimeout(timer);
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
    try {
      recorder = new MediaRecorder(stream, { mimeType });
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        if (hasSpeech) {
          const extension = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
          const audio = new File(chunks, `recording.${extension}`, { type: mimeType });
          if (audio.size) submit(audio, manualEnd ?? lastVoice, manualEnd === undefined ? "vad" : "manual");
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
      recorder.stop();
    };
    let context: AudioContext | undefined;
    let timer: number | undefined;
    setManual(true);
    try {
      const audioContext = new AudioContext();
      context = audioContext;
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 1024;
      audioContext.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const updateDetection = () => setManual(audioContext.state !== "running");
      audioContext.onstatechange = updateDetection;
      updateDetection();
      void audioContext.resume().catch(() => {});
      timer = window.setInterval(() => {
        if (recorder.state !== "recording" || audioContext.state !== "running") return;
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        const db = 10 * Math.log10(Math.max(energy / samples.length, 1e-6));
        workspace?.style.setProperty("--voice-level", String(Math.min(1, Math.max(0, (db + 60) / 54))));
        const now = performance.now();
        loudSamples = db > -42 ? loudSamples + 1 : 0;
        if (loudSamples >= 2 || (hasSpeech && loudSamples > 0)) {
          hasSpeech = true;
          lastVoice = now;
        }
        if (hasSpeech ? now - lastVoice >= 1000 || now - started >= 45000 : now - started >= 30000) recorder.stop();
      }, 80);
    } catch {
      // The explicit send action remains available without Web Audio.
    }
    return () => {
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
      finish.current = null;
      window.clearInterval(timer);
      workspace?.style.removeProperty("--voice-level");
      if (context) {
        context.onstatechange = null;
        void context.close().catch(() => {});
      }
    };
  }, [enabled, visible, stream, waiting, workspaceRef]);

  return { connected: Boolean(stream?.active), manual: manual && enabled && !waiting && Boolean(stream?.active),
    finishPhrase: () => finish.current?.() };
}
