import assert from "node:assert/strict";
import { test } from "node:test";
import { createEarlyTranscription } from "../app/early-transcription.ts";

test("the final turn takes the existing early result exactly once", async () => {
  const early = createEarlyTranscription();
  const pending = Promise.withResolvers();
  early.start(() => pending.promise);
  early.start(() => assert.fail("Duplicate recognition request"));
  const final = early.take();
  pending.resolve("Найди выгодный заказ");
  assert.equal(await final, "Найди выгодный заказ");
  assert.equal(early.take(), undefined);
});

test("resumed speech discards the prefix even if the partial result already arrived", async () => {
  const early = createEarlyTranscription();
  let signal;
  early.start(async value => {
    signal = value;
    return "Предложи";
  });
  await Promise.resolve();
  early.cancel();
  assert.ok(signal.aborted);
  assert.equal(early.take(), undefined);
});

test("an undecodable prefix falls back to recognition of the full recording", async () => {
  const early = createEarlyTranscription();
  early.start(async () => { throw new Error("Invalid WebM prefix"); });
  assert.equal(await early.take(), undefined);
});

test("the shorter silence applies only to a recognized lookup and resets when speech resumes", async () => {
  const isLookup = result => result.fast_end === true;
  const pending = Promise.withResolvers();
  const early = createEarlyTranscription();
  early.start(() => pending.promise);
  assert.equal(early.silenceMs(isLookup), 1000);
  pending.resolve({ fast_end: true });
  await Promise.resolve();
  assert.equal(early.silenceMs(isLookup), 700);
  early.cancel();
  assert.equal(early.silenceMs(isLookup), 1000);
  early.start(async () => ({ fast_end: false }));
  await Promise.resolve();
  assert.equal(early.silenceMs(isLookup), 1000);
  await early.take();
});
