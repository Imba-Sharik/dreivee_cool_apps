import type { VoiceTranscript } from "@/shared/api/generated/types";

export function openSpeechStream(origin: string) {
  const url = new URL("/ws/voice/transcribe/", origin || window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url);
  let pending: ArrayBuffer[] = [];
  let ended = false;
  let settled = false;
  let resolve!: (value?: VoiceTranscript) => void;
  const result = new Promise<VoiceTranscript | undefined>(done => { resolve = done; });
  let timer = window.setTimeout(() => settle(), 3000);

  function settle(value?: VoiceTranscript) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    pending = [];
    resolve(value);
    socket.close();
  }
  socket.onopen = () => {
    if (settled) return;
    if (!ended) clearTimeout(timer);
    pending.forEach(frame => socket.send(frame));
    pending = [];
    if (ended) socket.send("end");
  };
  socket.onmessage = event => {
    try {
      const data = JSON.parse(event.data);
      if (ended && data.model === "yandex-speechkit-v3" && typeof data.transcript === "string" &&
        data.transcript.trim() && Number.isFinite(data.stt_latency_ms) && typeof data.speech_overlap === "boolean") {
        settle(data);
      } else settle();
    } catch { settle(); }
  };
  socket.onerror = socket.onclose = () => settle();
  return {
    send(frame: ArrayBuffer) {
      if (settled || ended) return;
      if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 96000) socket.send(frame);
      else if (socket.readyState === WebSocket.CONNECTING && pending.length < 64) pending.push(frame);
      else settle();
    },
    finish() {
      ended = true;
      if (!settled) {
        if (socket.readyState === WebSocket.OPEN) socket.send("end");
        clearTimeout(timer);
        timer = window.setTimeout(() => settle(), 4000);
      }
      const upload = performance.now();
      return result.then(reply => reply && { reply, upload, received: performance.now() });
    },
    cancel: () => settle(),
  };
}
