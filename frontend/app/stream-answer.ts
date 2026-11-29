import type { AnswerVoiceTranscriptMutationRequest, VoiceAnswerResponse } from "@/shared/api/generated/types";

export async function streamAnswer(origin: string, request: AnswerVoiceTranscriptMutationRequest,
  onSpeech: (text: string) => void): Promise<VoiceAnswerResponse> {
  const response = await fetch(origin + "/api/voice/answer/", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify(request),
  });
  if (!response.ok) throw new Error("Answer request failed");
  if (!response.headers.get("Content-Type")?.includes("text/event-stream")) return response.json();
  if (!response.body) throw new Error("Empty answer stream");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Stream closed before final answer");
      buffer += value;
      let boundary;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const lines = buffer.slice(0, boundary.index).split(/\r?\n/);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const event = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
        const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5)).join("\n");
        if (event === "answer") return JSON.parse(data);
        if (event === "speech") onSpeech(JSON.parse(data).text);
      }
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}
