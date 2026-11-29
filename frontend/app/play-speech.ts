import type { SynthesizeVoiceMutationRequest } from "@/shared/api/generated/types";

const mp3 = "audio/mpeg";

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

async function appendStream(source: MediaSource, body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  await waitForEvent(source, "sourceopen", signal);
  const buffer = source.addSourceBuffer(mp3);
  const reader = body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      signal.throwIfAborted();
      buffer.appendBuffer(new Uint8Array(value));
      await waitForEvent(buffer, "updateend", signal);
    }
    signal.throwIfAborted();
    source.endOfStream();
  } finally {
    reader.releaseLock();
  }
}

export async function playSpeech(apiOrigin: string, text: string, controller: AbortController, previous?: Promise<void>) {
  const { signal } = controller;
  const payload: SynthesizeVoiceMutationRequest = { text };
  const response = await fetch(`${apiOrigin}/api/voice/synthesize/`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal,
  });
  if (!response.ok || !response.body) throw new Error("Speech synthesis failed");
  await previous;
  signal.throwIfAborted();

  const source = typeof MediaSource !== "undefined" && MediaSource.isTypeSupported(mp3) ? new MediaSource() : null;
  const url = URL.createObjectURL(source ?? await response.blob());
  const audio = new Audio();
  try {
    signal.throwIfAborted();
    const ended = waitForEvent(audio, "ended", signal);
    const appended = source ? appendStream(source, response.body, signal) : Promise.resolve();
    audio.src = url;
    await Promise.all([appended, ended, audio.play()]);
  } finally {
    audio.pause();
    URL.revokeObjectURL(url);
  }
}
