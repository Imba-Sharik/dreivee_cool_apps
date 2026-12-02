import assert from "node:assert/strict";
import { test } from "node:test";
import { streamAnswer, VoiceConnectionLost } from "../app/stream-answer.ts";

const request = { transcript: "Предложи 500", demo: { session: "session-id", request_id: "command-id", revision: 0 } };
const eventStream = body => new Response(body, { headers: { "Content-Type": "text/event-stream" } });

test("a dropped answer stream is retried with the exact original request ID", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return calls.length === 1 ? eventStream("") : eventStream('event: answer\ndata: {"answer":"Ставка отправлена."}\n\n');
  });
  const result = await streamAnswer("", request, () => {});
  assert.deepEqual(calls, [request, request]);
  assert.equal(result.answer, "Ставка отправлена.");
});

test("closing the conversation prevents a retry with an unknown outcome", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new TypeError("Disconnected"); });
  await assert.rejects(streamAnswer("", request, () => {}, undefined, () => false), VoiceConnectionLost);
  assert.equal(fetch.mock.callCount(), 1);
});

test("cancelling an active answer propagates to fetch and prevents retry", async t => {
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    controller.abort();
    signal.throwIfAborted();
  });
  await assert.rejects(streamAnswer("", request, () => {}, undefined, undefined, controller.signal),
    { name: "AbortError" });
  assert.equal(fetch.mock.callCount(), 1);
});
