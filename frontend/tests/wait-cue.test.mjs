import assert from "node:assert/strict";
import { test } from "node:test";
import { scheduleWaitCue } from "../app/wait-cue.ts";
import { streamAnswer } from "../app/stream-answer.ts";

test("model progress is separate from first speech and the final answer", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(
    'event: working\ndata: {}\n\nevent: speech\ndata: {"text":"Текст."}\n\nevent: answer\ndata: {"answer":"Текст."}\n\n',
    { headers: { "Content-Type": "text/event-stream" } },
  ));
  const events = [];
  const result = await streamAnswer("", { transcript: "Совет" },
    phrase => events.push(phrase), () => events.push("working"));
  assert.deepEqual(events, ["working", "Текст."]);
  assert.equal(result.answer, "Текст.");
});

test("a fast reply or hidden tab suppresses the waiting cue", () => {
  const original = { window: globalThis.window, document: globalThis.document };
  let fire;
  globalThis.window = { setTimeout: (fn, ms) => { assert.equal(ms, 350); fire = fn; return 1; },
    clearTimeout: () => { fire = undefined; } };
  globalThis.document = { hidden: false };
  const context = { state: "running", createOscillator() { assert.fail("Cue should be silent"); } };
  try {
    const cancel = scheduleWaitCue(context, () => assert.fail("Cue should be silent"));
    cancel();
    assert.equal(fire, undefined);
    scheduleWaitCue(context, () => assert.fail("Cue should be silent"));
    document.hidden = true;
    fire();
  } finally {
    Object.assign(globalThis, original);
  }
});
