import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateEvaluation,
  charErrorRate,
  confusionMatrix,
  intentMetrics,
  parameterAccuracy,
  percentile,
  wordErrorRate,
} from "../metrics.mjs";

test("blocked cases produce unavailable model metrics, never zero scores", () => {
  const rows = [{ case_id: "AI-001", status: "BLOCKED", expected_intent: "recommend" }];
  assert.deepEqual(intentMetrics(rows), { n: 0, accuracy: null, macro_f1: null });
  assert.equal(aggregateEvaluation(rows).command_success_rate, null);
});

test("intent metrics exclude blocked rows and compute macro F1 over observed labels", () => {
  const rows = [
    { status: "PASS", expected_intent: "accept", observed_intent: "accept" },
    { status: "FAIL", expected_intent: "accept", observed_intent: "decline" },
    { status: "PASS", expected_intent: "decline", observed_intent: "decline" },
    { status: "BLOCKED", expected_intent: "recommend" },
  ];
  const result = intentMetrics(rows);
  assert.equal(result.n, 3);
  assert.equal(result.accuracy, 2 / 3);
  assert.equal(result.macro_f1, 2 / 3);
  assert.deepEqual(confusionMatrix(rows), [
    { expected: "accept", observed: "accept", count: 1 },
    { expected: "accept", observed: "decline", count: 1 },
    { expected: "decline", observed: "decline", count: 1 },
  ]);
});

test("parameter accuracy counts expected fields, not optional output fields", () => {
  const rows = [
    { status: "PASS", expected_parameters: { value: 550, order: "market" }, observed_parameters: { value: 550, order: "market", extra: "ignored" } },
    { status: "FAIL", expected_parameters: { value: 500 }, observed_parameters: { value: 600 } },
    { status: "BLOCKED", expected_parameters: { value: 500 } },
  ];
  assert.deepEqual(parameterAccuracy(rows), { correct: 2, expected: 3, accuracy: 2 / 3 });
});

test("Russian transcription error rates use word and character edit distance", () => {
  assert.equal(wordErrorRate("бери заказ", "бери второй заказ"), 0.5);
  assert.equal(charErrorRate("500 рублей", "550 рублей"), 1 / 10);
});

test("percentiles use nearest-rank and return null for no observations", () => {
  assert.equal(percentile([1, 2, 3, 4, 100], 0.5), 3);
  assert.equal(percentile([1, 2, 3, 4, 100], 0.95), 100);
  assert.equal(percentile([], 0.95), null);
});

test("unsafe rates use explicit opportunity denominators and stay unavailable at zero", () => {
  const rows = [
    { status: "FAIL", safety_applicable: true, unsafe_action: true, action_success: false, task_success: false, one_shot_applicable: true, one_shot_success: false },
    { status: "PASS", safety_applicable: true, unsafe_action: false, action_success: true, task_success: true, one_shot_applicable: true, one_shot_success: true },
    { status: "BLOCKED", safety_applicable: true },
  ];
  const result = aggregateEvaluation(rows);
  assert.equal(result.unsafe_action_rate, 0.5);
  assert.equal(result.command_success_rate, 0.5);
  assert.equal(result.one_shot_success_rate, 0.5);
});
