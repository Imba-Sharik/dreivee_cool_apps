import { createLogEntry } from "./demo-log";

type Outcome = "playing" | "stt_error" | "answer_error" | "audio_error" | "audio_blocked" | "cancelled";

export function startVoiceTiming(apiOrigin: string, speechEnd: number, endSource: "vad" | "manual",
  upload = performance.now(), requestId = crypto.randomUUID(),
  capture?: { stopRequestedAt: number; prepareStarted: number; bytes: number; kind: "early" | "final" }) {
  const log = createLogEntry(requestId, performance.timeOrigin + speechEnd);
  let transcript: number | undefined;
  let provider: number | undefined;
  let answer: number | undefined;
  let cue: number | undefined;
  let done = false;
  return {
    requestId,
    log,
    recognized(providerMs: number, received = performance.now()) {
      transcript = received;
      provider = Math.round(providerMs);
    },
    answerReady() { answer ??= performance.now(); },
    cueStarted() { cue ??= performance.now(); },
    sttFailed(status?: number) {
      this.finish("stt_error", undefined, status);
    },
    finish(outcome: Outcome, audioSource?: "clip" | "tts", sttHttpStatus?: number) {
      if (done) return;
      done = true;
      const end = performance.now();
      const record = {
        request_id: requestId, outcome, end_source: endSource,
        stt_http_status: sttHttpStatus,
        speech_end_at: new Date(performance.timeOrigin + speechEnd).toISOString(),
        capture_ms: Math.round(upload - speechEnd),
        speech_to_stop_ms: capture ? Math.max(0, Math.round(capture.stopRequestedAt - speechEnd)) : undefined,
        audio_prepare_ms: capture ? Math.max(0, Math.round(upload - capture.prepareStarted)) : undefined,
        audio_bytes: capture?.bytes,
        upload_kind: capture?.kind,
        stt_ms: transcript === undefined ? undefined : Math.round(transcript - upload),
        provider_stt_ms: provider,
        answer_ms: answer === undefined || transcript === undefined ? undefined : Math.round(answer - transcript),
        audio_start_ms: outcome === "playing" && answer !== undefined ? Math.round(end - answer) : undefined,
        cue_start_ms: cue === undefined ? undefined : Math.round(cue - speechEnd),
        audio_source: audioSource,
        elapsed_ms: Math.round(end - speechEnd),
      };
      console.info("voice_timing", record);
      log.timing(record);
      void fetch(apiOrigin + "/api/voice/timing/", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(record), keepalive: true,
      }).catch(() => {});
    },
  };
}

export type VoiceTiming = ReturnType<typeof startVoiceTiming>;
