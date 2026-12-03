"use client";

import { type MouseEvent, type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import type { VoiceTranscript } from "@/shared/api/generated/types";
import { createEarlyTranscription, earlyPauseMs } from "./early-transcription";
import { endsConversation } from "./conversation-end";
import { withWebmDuration } from "./webm-duration";
import { createCabinSpeechGate } from "./cabin-noise";

const formats = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
const vadPollMs = 20;
const speechOnsetMs = 80;
const maxRecordingMs = 45000;
type EarlyResult = { reply: VoiceTranscript; upload: number; received: number; prepareStarted: number; bytes: number };
type Interruption = { text: string; done?: Promise<void> };
type Capture = { prepareStarted: number; stopRequestedAt: number };

export function useVoiceInput(enabled: boolean, waiting: boolean, workspaceRef: RefObject<HTMLDivElement | null>,
  onAudio: (audio: File, speechEnd: number, source: "vad" | "manual", recordingId: string,
    capture: Capture, early?: Promise<EarlyResult | undefined>, interruption?: Interruption) => void,
  onFailure: (message: string) => void,
  onEarlyAudio: (audio: File, signal: AbortSignal, recordingId: string) => Promise<VoiceTranscript>,
  sharedAudioContext: RefObject<AudioContext | null>, manualOnly: boolean, noisyCabin: boolean, verifySpeaker: boolean,
  playingText: RefObject<string>, onInterrupt: () => Promise<void> | undefined) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [manual, setManual] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingCycle, setRecordingCycle] = useState(0);
  const [visible, setVisible] = useState(true);
  const finish = useRef<(() => void) | null>(null);
  const [manualSubmit, setManualSubmit] = useState<{ id: string; send: () => void } | null>(null);
  const manualStarted = useRef(false);
  const capturingSpeech = useRef(false);
  const fail = useEffectEvent(onFailure);
  const submit = useEffectEvent(onAudio);
  const requestEarly = useEffectEvent(onEarlyAudio);
  const interrupt = useEffectEvent(onInterrupt);
  const [interrupting, setInterrupting] = useState(false);
  const suspended = waiting && !interrupting;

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
        if (!manualOnly && !retried && error instanceof DOMException && error.name === "NotReadableError") {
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
  }, [enabled, visible, manualOnly]);

  useEffect(() => {
    if (!enabled) manualStarted.current = false;
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !visible || !stream?.active || suspended || (manualOnly && manualStarted.current)) return;
    const mimeType = formats.find(format => MediaRecorder.isTypeSupported(format));
    if (!mimeType) {
      fail("Браузер не поддерживает формат записи. Попробуйте другой браузер.");
      return;
    }
    const workspace = workspaceRef.current;
    let recorder: MediaRecorder;
    let chunks: Blob[] = [];
    let hasSpeech = false;
    let interruption: Interruption | undefined;
    let loudSince: number | undefined;
    let lastVoice = 0;
    let manualEnd: number | undefined;
    let started = performance.now();
    const earlyDelay = manualOnly || verifySpeaker ? undefined : earlyPauseMs(mimeType, window.location.search);
    const early = createEarlyTranscription<EarlyResult>();
    let requestedEarly = false;
    let flushAt: number | undefined;
    let disposed = false;
    let submitted = false;
    let recordingId = "";
    let recordingLimit: number | undefined;
    let stopRequestedAt = 0;
    const stopRecording = () => {
      stopRequestedAt = performance.now();
      recorder.stop();
    };
    const startRecording = () => {
      recordingId = crypto.randomUUID();
      recorder.start();
      setRecording(recorder.state === "recording");
      recordingLimit = window.setTimeout(() => {
        if (recorder.state === "recording") stopRecording();
      }, maxRecordingMs);
    };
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
          const prepareStarted = performance.now();
          const audio = recording();
          const id = recordingId;
          const duration = performance.now() - started;
          early.start(async signal => {
            const uploadable = await withWebmDuration(audio, duration);
            signal.throwIfAborted();
            const upload = performance.now();
            const reply = await requestEarly(uploadable, signal, id);
            return { reply, upload, received: performance.now(), prepareStarted, bytes: uploadable.size };
          });
        }
      };
      recorder.onstop = async () => {
        window.clearTimeout(recordingLimit);
        if (disposed || submitted) return;
        if (manualOnly) {
          setManualSubmit(null);
          stream.getTracks().forEach(track => track.stop());
          console.info("qa_voice_capture", { recording_id: recordingId, event: "stop",
            reason: manualEnd === undefined ? "timeout" : "submit", microphone: "released",
            duration_ms: Math.round(stopRequestedAt - started),
            audio_bytes: chunks.reduce((bytes, chunk) => bytes + chunk.size, 0) });
          if (manualEnd === undefined) {
            fail("Время записи истекло. Включите микрофон для новой попытки.");
            return;
          }
        }
        setRecording(false);
        if (hasSpeech) {
          submitted = true;
          const prepareStarted = performance.now();
          const audio = recording();
          if (audio.size) {
            const uploadable = await withWebmDuration(audio, performance.now() - started);
            if (!disposed) {
              submit(uploadable, manualEnd ?? lastVoice, manualEnd === undefined ? "vad" : "manual",
              recordingId, { prepareStarted, stopRequestedAt: stopRequestedAt || prepareStarted }, early.take(), interruption);
              setInterrupting(false);
            }
          }
          else fail("Запись пуста. Включите микрофон и попробуйте ещё раз.");
        } else {
          // Bound silent buffers without releasing the device or posting silence.
          chunks = [];
          loudSince = undefined;
          started = performance.now();
          if (!disposed) startRecording();
        }
      };
      recorder.onerror = () => fail("Запись прервалась. Включите микрофон ещё раз.");
      startRecording();
      if (manualOnly) manualStarted.current = true;
    } catch {
      fail("Не удалось начать запись. Проверьте микрофон.");
      return;
    }
    finish.current = () => {
      if (disposed || manualEnd !== undefined || recorder.state !== "recording") return;
      hasSpeech = true;
      manualEnd = performance.now();
      early.cancel();
      stopRecording();
    };
    if (manualOnly) {
      setManualSubmit({ id: recordingId, send: finish.current });
      const { echoCancellation, noiseSuppression, autoGainControl } = stream.getAudioTracks()[0]?.getSettings() ?? {};
      console.info("qa_voice_capture", { recording_id: recordingId, event: "start",
        source: "manual_mode", microphone: "active", player: waiting ? "busy" : "idle",
        echoCancellation, noiseSuppression, autoGainControl,
        at: new Date(performance.timeOrigin + started).toISOString() });
    }
    let context: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    let onAudioState: (() => void) | undefined;
    let timer: number | undefined;
    setManual(true);
    try {
      if (manualOnly) return cleanup;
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
      let lastMeterPaint = 0;
      const aboveBackground = createCabinSpeechGate();
      timer = window.setInterval(() => {
        if (recorder.state !== "recording" || audioContext.state !== "running") return;
        meter.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        const db = 10 * Math.log10(Math.max(energy / samples.length, 1e-6));
        const now = performance.now();
        if (now - lastMeterPaint >= 80) {
          workspace?.style.setProperty("--voice-level", String(Math.min(1, Math.max(0, (db + 60) / 54))));
          lastMeterPaint = now;
        }
        const playback = manualOnly ? "" : playingText.current;
        const exceedsBackground = aboveBackground(db, hasSpeech);
        const loud = noisyCabin || playback ? exceedsBackground : db > -42;
        loudSince = loud ? loudSince ?? now : undefined;
        capturingSpeech.current = hasSpeech || loudSince !== undefined;
        if (loudSince !== undefined && (hasSpeech || now - loudSince >= (playback ? 160 : speechOnsetMs))) {
          if (playback && !interruption) {
            setInterrupting(true);
            interruption = { text: playback, done: interrupt() };
          }
          hasSpeech = true;
          lastVoice = now;
          if (requestedEarly) {
            early.cancel();
            requestedEarly = false;
          }
        }
        const silence = now - lastVoice;
        if (hasSpeech ? silence >= early.silenceMs(({ reply }) => reply.fast_end === true || endsConversation(reply.transcript)) :
          now - started >= 30000) {
          stopRecording();
        } else if (earlyDelay !== undefined && hasSpeech && !requestedEarly && flushAt === undefined && silence >= earlyDelay) {
          requestedEarly = true;
          flushAt = lastVoice;
          recorder.requestData();
        }
      }, vadPollMs);
    } catch {
      // The explicit send action remains available without Web Audio.
    }
    return cleanup;

    function cleanup() {
      disposed = true;
      if (manualOnly) setManualSubmit(null);
      setInterrupting(false);
      setRecording(false);
      recorder.onstop = null;
      early.cancel();
      recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
      finish.current = null;
      capturingSpeech.current = false;
      window.clearTimeout(recordingLimit);
      window.clearInterval(timer);
      workspace?.style.removeProperty("--voice-level");
      source?.disconnect();
      analyser?.disconnect();
      if (context) {
        if (onAudioState) context.removeEventListener("statechange", onAudioState);
        if (context !== sharedAudioContext?.current) void context.close().catch(() => {});
      }
    };
  }, [enabled, visible, stream, suspended, workspaceRef, sharedAudioContext, noisyCabin, verifySpeaker, manualOnly, recordingCycle, playingText]);

  const ready = recording && enabled && !waiting && visible && Boolean(stream?.active);
  return { ready, listenAgain: () => { if (!manualOnly) setRecordingCycle(cycle => cycle + 1); }, connected: Boolean(stream?.active), capturingSpeech,
    manual: manual && enabled && !waiting && Boolean(stream?.active) && (!manualOnly || Boolean(manualSubmit)),
    finishPhrase: (event: MouseEvent<HTMLButtonElement>) => {
      if (manualOnly) {
        if (manualSubmit) console.info("qa_voice_capture", { recording_id: manualSubmit.id,
          event: event.type, trusted: event.isTrusted, reason: event.isTrusted ? undefined : "synthetic_event" });
        if (event.isTrusted) manualSubmit?.send();
      } else finish.current?.();
    } };
}
