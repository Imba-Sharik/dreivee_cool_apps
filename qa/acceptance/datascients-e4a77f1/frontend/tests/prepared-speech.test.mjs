import assert from "node:assert/strict";
import { test } from "node:test";
import { playSpeech } from "../app/play-speech.ts";

const url = "/voice/1234567890abcdef12345678.mp3";
class Player extends EventTarget {
  constructor(clipError) { super(); this.clipError = clipError; }
  async play() {
    if (this.src === url && this.clipError) throw this.clipError;
    setImmediate(() => this.dispatchEvent(new Event("ended")));
  }
  pause() {}
}

test("prepared speech plays directly, using live TTS only if the asset is missing", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (endpoint, options) => {
    calls.push([endpoint, JSON.parse(options.body).text]);
    return new Response("mp3");
  });
  const played = [];
  const play = error => playSpeech(new Player(error), "", "Точная реплика", new AbortController(),
    undefined, source => played.push(source), url);
  await play();
  assert.deepEqual(calls, []);
  await play(new DOMException("Missing audio", "NotSupportedError"));
  assert.deepEqual(calls, [["/api/voice/synthesize/", "Точная реплика"]]);
  assert.deepEqual(played, ["clip", "tts"]);
  await assert.rejects(play(new DOMException("Blocked", "NotAllowedError")), { name: "NotAllowedError" });
  assert.equal(calls.length, 1);
});

test("a live fare with no clip sends the exact current answer to synthesis", async t => {
  const text = "Заказ принят за 731 рубль. Подача у нового входа.";
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("mp3"));
  const played = [];
  await playSpeech(new Player(), "", text, new AbortController(), undefined, source => played.push(source));
  assert.equal(fetch.mock.callCount(), 1);
  const [endpoint, options] = fetch.mock.calls[0].arguments;
  assert.equal(endpoint, "/api/voice/synthesize/");
  assert.deepEqual(JSON.parse(options.body), { text });
  assert.deepEqual(played, ["tts"]);
});

for (const source of ["clip", "tts"]) {
  test(`closing the assistant before ${source} starts suppresses late playback and extra synthesis`, async t => {
    await checkCancelledPlayback(t, source);
  });
}

async function checkCancelledPlayback(t, source) {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("mp3"));
  const controller = new AbortController();
  const player = new Player();
  const requested = Promise.withResolvers();
  const allowed = Promise.withResolvers();
  t.mock.method(player, "play", () => {
    requested.resolve();
    return allowed.promise;
  });
  const pause = t.mock.method(player, "pause");
  const started = t.mock.fn();
  const playing = playSpeech(player, "", "Отменено.", controller, undefined, started, source === "clip" ? url : undefined);
  await requested.promise;
  controller.abort();
  await assert.rejects(playing, { name: "AbortError" });
  allowed.resolve();
  await allowed.promise;
  assert.equal(pause.mock.callCount(), 1);
  assert.equal(started.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), source === "clip" ? 0 : 1);
}

test("a media error after playback starts does not repeat the spoken reply", async t => {
  const fetch = t.mock.method(globalThis, "fetch");
  const player = new Player();
  t.mock.method(player, "play", async () => {});
  const started = Promise.withResolvers();
  const playing = playSpeech(player, "", "Отменено.", new AbortController(), undefined, started.resolve, url);
  assert.equal(await started.promise, "clip");
  player.dispatchEvent(new Event("error"));
  await assert.rejects(playing);
  assert.equal(fetch.mock.callCount(), 0);
});
