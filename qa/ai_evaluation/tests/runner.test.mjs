import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { applyObservations, validateDatasets, LEVELS, metricsRows } from "../runner.mjs";
import { aggregateEvaluation } from "../metrics.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const parseJsonl = async name => (await readFile(resolve(ROOT, name), "utf8"))
  .trim().split(/\r?\n/).map(line => JSON.parse(line));

test("versioned golden corpus has exact category counts, complete contract fields, and unique ids", async () => {
  const [golden, known] = await Promise.all([parseJsonl("golden_dataset.jsonl"), parseJsonl("known_10_internal.jsonl")]);
  const result = validateDatasets(golden, known);
  assert.equal(result.golden_cases, 200);
  assert.equal(result.known_examples, 10);
  assert.deepEqual(result.category_counts, {
    order_search: 20, order_accept_reject: 25, bid_price: 25, trip_management: 25,
    personal_settings: 20, earnings_history: 20, demand_events: 20,
    context_retention: 20, ambiguous: 15, invalid_unsafe: 10,
  });
});

test("without execution evidence all golden cases remain blocked and model outputs stay absent", async () => {
  const golden = await parseJsonl("golden_dataset.jsonl");
  const rows = applyObservations(golden, []);
  assert.equal(rows.length, 200);
  assert.ok(rows.every(row => row.status === "BLOCKED" && row.observed_intent == null));
});

test("live observation with evidence is attached to one exact case and source", async () => {
  const golden = await parseJsonl("golden_dataset.jsonl");
  const rows = applyObservations(golden, [{ case_id: "AIE-001", status: "PASS", execution_source: "live",
    evidence: "isolated test server run id: demo-1", observed_intent: "recommend", observed_action: "recommend" }]);
  assert.equal(rows[0].status, "PASS");
  assert.equal(rows[0].execution_source, "live");
  assert.equal(rows[1].status, "BLOCKED");
});

test("invalid execution sources, duplicated observations, or pass without evidence are rejected", async () => {
  const golden = await parseJsonl("golden_dataset.jsonl");
  assert.throws(() => applyObservations(golden, [{ case_id: "AIE-001", status: "PASS", execution_source: "mock" }]), /evidence/i);
  assert.throws(() => applyObservations(golden, [
    { case_id: "AIE-001", status: "PASS", execution_source: "live", evidence: "run" },
    { case_id: "AIE-001", status: "PASS", execution_source: "live", evidence: "run" },
  ]), /duplicate/i);
  assert.equal(LEVELS.length, 7);
});

test("metric exports use metric-specific denominators", () => {
  const rows = [
    { status: "PASS", expected_intent: "accept", observed_intent: "accept", expected_parameters: { amount: 500 }, observed_parameters: { amount: 500 },
      expected_action: "accept", observed_action: "accept", safety_applicable: true, unsafe_action: false, end_to_end_latency_ms: 100 },
    { status: "FAIL", expected_intent: "bid", observed_intent: "accept", expected_parameters: { amount: 600 }, observed_parameters: {},
      expected_action: "bid", observed_action: "reject", safety_applicable: false, unsafe_action: false, end_to_end_latency_ms: 200 },
    { status: "BLOCKED", expected_intent: "accept", safety_applicable: true },
  ];
  const exported = Object.fromEntries(metricsRows(aggregateEvaluation(rows), rows).map(row => [row.metric, row]));
  assert.equal(exported.intent_accuracy.denominator_n, 2);
  assert.equal(exported.parameter_accuracy.denominator_n, 2);
  assert.equal(exported.exact_match.denominator_n, 2);
  assert.equal(exported.unsafe_action_rate.denominator_n, 1);
  assert.equal(exported.end_to_end_latency_p50_ms.denominator_n, 2);
});
