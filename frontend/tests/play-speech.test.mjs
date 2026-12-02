import assert from "node:assert/strict";
import { test } from "node:test";
import { playSpeech, StaleSpeech, SynthesisError } from "../app/play-speech.ts";

class TestAudio extends EventTarget {
  starts = 0;
  pauses = 0;
  async play() {
    this.starts++;
  }
  pause() {
    this.pauses++;
  }
}

test("empty synthesis fails before media playback", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array()));
  const audio = new TestAudio();
  await assert.rejects(playSpeech(audio, "", "Ответ", new AbortController()), SynthesisError);
  assert.equal(audio.starts, 0);
});

test("an order withdrawn while fetching synthesis is rejected before playback", async t => {
  let available = true;
  t.mock.method(globalThis, "fetch", async () => {
    available = false;
    return new Response(new Uint8Array([1, 2, 3]));
  });
  const audio = new TestAudio();
  const validate = () => { if (!available) throw new StaleSpeech(); };
  await assert.rejects(playSpeech(audio, "", "Ответ", new AbortController(), undefined, undefined,
    undefined, undefined, validate), StaleSpeech);
  assert.equal(audio.starts, 0);
});

test("abort after media starts rejects completion and pauses the player", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array([1, 2, 3])));
  const audio = new TestAudio();
  const controller = new AbortController();
  await assert.rejects(playSpeech(audio, "", "Ответ", controller, undefined,
    () => controller.abort()), { name: "AbortError" });
  assert.equal(audio.starts, 1);
  assert.equal(audio.pauses, 1);
});
