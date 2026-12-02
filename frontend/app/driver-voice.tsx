"use client";

import { useEffect, useRef, useState } from "react";
import { checkDriverVoice } from "@/shared/api/generated/clients/checkDriverVoice";
import { Button } from "@/shared/ui/button";

export const driverVoiceKey = "drive-driver-voice-campplus-v1";

export async function checkRecording(origin: string, recording: Blob, profile?: string, signal?: AbortSignal) {
  // decodeAudioData resamples to the OfflineAudioContext rate, including Opus and AAC input.
  const rate = 16000;
  const context = new OfflineAudioContext(1, 1, rate);
  const pcm = await context.decodeAudioData(await recording.arrayBuffer());
  if (pcm.duration > 50) throw new Error("Фраза слишком длинная.");
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const wav = new DataView(buffer);
  const tag = (offset: number, name: string) => [...name].forEach((c, i) => wav.setUint8(offset + i, c.charCodeAt(0)));
  tag(0, "RIFF"); wav.setUint32(4, buffer.byteLength - 8, true); tag(8, "WAVE");
  tag(12, "fmt "); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
  wav.setUint32(24, rate, true); wav.setUint32(28, rate * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
  tag(36, "data"); wav.setUint32(40, buffer.byteLength - 44, true);
  const channels = Array.from({ length: pcm.numberOfChannels }, (_, i) => pcm.getChannelData(i));
  for (let i = 0; i < pcm.length; i++) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    wav.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sum / channels.length)) * 32767), true);
  }
  signal?.throwIfAborted();
  const audio = new File([buffer], "voice.wav", { type: "audio/wav" });
  return checkDriverVoice({ audio, ...(profile ? { profile } : {}) }, { baseURL: origin, signal });
}

export function DriverVoiceSetting({ origin, profile, enrolling, onStart, onEnroll, onProfile }: {
  origin: string; profile: string | null; enrolling: boolean;
  onStart: () => void; onEnroll: (active: boolean) => void; onProfile: (profile: string | null) => void;
}) {
  const [hint, setHint] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); onEnroll(false); }, [onEnroll]);

  async function enroll() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    onStart();
    onEnroll(true);
    let stream: MediaStream | undefined;
    let recorder: MediaRecorder | undefined;
    let timer: number | undefined;
    const stopTracks = () => stream?.getTracks().forEach(track => track.stop());
    try {
      setHint("Открываю микрофон…");
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      controller.signal.throwIfAborted();
      recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      const clip = await new Promise<Blob>((resolve, reject) => {
        controller.signal.addEventListener("abort", () => {
          if (recorder?.state === "recording") recorder.stop();
          reject(controller.signal.reason);
        }, { once: true });
        recorder!.onerror = () => reject(new Error("microphone"));
        recorder!.onstop = () => resolve(new Blob(chunks, { type: recorder!.mimeType }));
        recorder!.start();
        setHint("Запись, 9 секунд. Скажите: «Я начинаю смену. Покажи ближайшие заказы и подскажи, в каком районе сейчас больше пассажиров».");
        timer = window.setTimeout(() => { if (recorder?.state === "recording") recorder.stop(); }, 9000);
      });
      stopTracks();
      controller.signal.throwIfAborted();
      setHint("Проверяю образец…");
      const result = await checkRecording(origin, clip, undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
      controller.signal.throwIfAborted();
      if (result.decision === "enrolled" && result.profile) {
        onProfile(result.profile);
        setHint("");
      } else setHint("Повторите запись в тишине. Произнесите обе фразы своим обычным голосом.");
    } catch {
      if (!controller.signal.aborted) setHint("Образец не сохранён. Проверьте микрофон и связь, затем повторите.");
    } finally {
      window.clearTimeout(timer);
      stopTracks();
      if (active.current === controller) { active.current = null; onEnroll(false); }
    }
  }

  return <section className="driver-voice-setting" aria-label="Голос водителя">
    <strong>Слушать только мой голос</strong>
    <p>{profile ? "Профиль включён. В разговоре можно говорить без «Драйви»." :
      "Запишите образец без пассажиров. Сервер обработает запись, а профиль сохранится в этом браузере."}</p>
    {hint && <p role="status">{hint}</p>}
    {enrolling ? <Button variant="secondary" onClick={() => { active.current?.abort(); setHint(""); }}>Отменить запись</Button>
      : profile ? <Button variant="secondary" onClick={() => { onProfile(null); setHint(""); }}>Удалить голосовой профиль</Button>
      : <Button variant="secondary" onClick={() => void enroll()}>Записать мой голос</Button>}
  </section>;
}
