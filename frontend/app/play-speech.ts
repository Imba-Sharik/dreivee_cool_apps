import type { SynthesizeVoiceMutationRequest } from "@/shared/api/generated/types";

const mp3 = "audio/mpeg";
// 10 ms of silent PCM (mono WAV). Start this element during the user's tap.
const silence = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";

export function prepareSpeechPlayer(audio: HTMLAudioElement) {
  audio.src = silence;
  // The real playback attempt reports any remaining playback restriction.
  void audio.play().catch(() => {});
}

export class SynthesisError extends Error {}
export class StaleSpeech extends Error {}
export type SynthesisMilestone = "request" | "headers" | "first_bytes";

function waitForEvent(target: EventTarget, name: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const listeners = new AbortController();
    const done = (event: Event) => {
      listeners.abort();
      signal.removeEventListener("abort", done);
      if (event.type === name) resolve();
      else reject(signal.reason ?? new Error("Audio stream failed"));
    };
    target.addEventListener(name, done, { signal: listeners.signal });
    target.addEventListener("error", done, { signal: listeners.signal });
    signal.addEventListener("abort", done, { once: true });
  });
}

async function appendStream(source: MediaSource, body: ReadableStream<Uint8Array>, signal: AbortSignal,
  beforeFirstPlayback?: () => Promise<boolean>) {
  await waitForEvent(source, "sourceopen", signal);
  const buffer = source.addSourceBuffer(mp3);
  const reader = body.getReader();
  let received = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      signal.throwIfAborted();
      if (!value.byteLength) continue;
      received = true;
      buffer.appendBuffer(new Uint8Array(value));
      await waitForEvent(buffer, "updateend", signal);
      if (beforeFirstPlayback && buffer.buffered.length) {
        if (!await beforeFirstPlayback()) {
          await reader.cancel();
          return;
        }
        beforeFirstPlayback = undefined;
      }
    }
    signal.throwIfAborted();
    if (!received) throw new SynthesisError("Empty speech synthesis stream");
    source.endOfStream();
  } finally {
    reader.releaseLock();
  }
}

export async function playSpeech(audio: HTMLAudioElement, apiOrigin: string, text: string, controller: AbortController,
  previous?: Promise<void>, onPlaying?: (source: "clip" | "tts") => void, clipUrl?: string,
  beforePlay?: (signal: AbortSignal) => Promise<boolean>, validate?: () => void,
  observe?: (stage: SynthesisMilestone) => void) {
  const { signal } = controller;
  if (clipUrl && /^\/voice\/[a-f0-9]{24}\.mp3$/.test(clipUrl)) {
    await previous;
    if (beforePlay && !await beforePlay(signal)) return;
    signal.throwIfAborted();
    validate?.();
    let started = false;
    const attempt = new AbortController();
    const cancel = () => attempt.abort();
    signal.addEventListener("abort", cancel, { once: true });
    audio.src = clipUrl;
    const source = audio.src;
    try {
      await Promise.all([
        waitForEvent(audio, "ended", attempt.signal),
        audio.play().then(() => {
          attempt.signal.throwIfAborted();
          started = true;
          validate?.();
          onPlaying?.("clip");
        }),
      ]);
      return;
    } catch (error) {
      if (signal.aborted || started || (error instanceof DOMException && error.name === "NotAllowedError")) throw error;
      // A stale or missing asset can occur during a rolling deployment. Speak the same text.
    } finally {
      if (audio.src === source) audio.pause();
      attempt.abort();
      signal.removeEventListener("abort", cancel);
    }
  }
  const payload: SynthesizeVoiceMutationRequest = { text };
  observe?.("request");
  const response = await fetch(`${apiOrigin}/api/voice/synthesize/`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal,
  });
  observe?.("headers");
  if (!response.ok || !response.body) throw new SynthesisError("Speech synthesis failed");

  const source = typeof MediaSource !== "undefined" && MediaSource.isTypeSupported(mp3) ? new MediaSource() : null;
  let first = true;
  const body = observe ? response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(value, stream) {
      if (first && value.byteLength) {
        first = false;
        observe("first_bytes");
      }
      stream.enqueue(value);
    },
  })) : response.body;
  const audioData = source ?? await new Response(body, {
    headers: { "Content-Type": response.headers.get("Content-Type") ?? mp3 },
  }).blob();
  if (audioData instanceof Blob && !audioData.size) throw new SynthesisError("Empty speech synthesis response");
  await previous;
  signal.throwIfAborted();
  await previous;
  signal.throwIfAborted();
  const url = URL.createObjectURL(audioData);
  try {
    if (!source && beforePlay && !await beforePlay(signal)) return;
    signal.throwIfAborted();
    validate?.();
    audio.src = url;
    const playback = () => Promise.all([waitForEvent(audio, "ended", signal), Promise.resolve().then(() => {
      validate?.();
      return audio.play();
    }).then(() => {
      signal.throwIfAborted();
      validate?.();
      onPlaying?.("tts");
    })]);
    if (source && beforePlay) {
      let played: ReturnType<typeof playback> | undefined;
      await appendStream(source, body, signal, async () => {
        if (!await beforePlay(signal)) return false;
        signal.throwIfAborted();
        played = playback();
        void played.catch(() => controller.abort());
        return true;
      });
      await played;
    } else {
      await Promise.all([source && appendStream(source, body, signal), playback()]);
    }
  } finally {
    if (audio.src === url) audio.pause();
    URL.revokeObjectURL(url);
  }
}
