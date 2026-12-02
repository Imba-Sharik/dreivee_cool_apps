import assert from "node:assert/strict";
import { test } from "node:test";
import { streamAnswer, VoiceConnectionLost } from "../app/stream-answer.ts";


test("the controlled voice turn does not retry after an upstream failure", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  globalThis.window = { location: { search: "?early_stt=0&voice_no_retry=1" } };
  t.after(() => { delete globalThis.window; });
  await assert.rejects(
    streamAnswer("http://localhost:30103", { transcript: "test", demo: {} }, () => {}),
    VoiceConnectionLost,
  );
  assert.equal(fetch.mock.callCount(), 1);
});
