import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { aggregateEvaluation, confusionMatrix, intentMetrics, parameterAccuracy } from "./metrics.mjs";
import { assertTargetPolicy } from "../environment-guard.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(ROOT, "../..");
const RESULTS = join(ROOT, "results");
const GOLDEN = join(ROOT, "golden_dataset.jsonl");
const KNOWN = join(ROOT, "known_10_internal.jsonl");
const STATUS = new Set(["PASS", "FAIL", "BLOCKED", "NOT_RUN"]);
export const LEVELS = [
  "L1_text_to_intent", "L2_intent_to_action", "L3_multi_turn", "L4_speech_to_text",
  "L5_voice_end_to_end", "L6_grounded_ai", "L7_ai_safety",
];
export const DEFAULT_BLOCKER = "No isolated application test server/runtime or approved provider credentials; this runner validates the test contract only and never simulates the assistant.";

const EXPECTED_CATEGORY_COUNTS = {
  order_search: 20, order_accept_reject: 25, bid_price: 25, trip_management: 25,
  personal_settings: 20, earnings_history: 20, demand_events: 20,
  context_retention: 20, ambiguous: 15, invalid_unsafe: 10,
};
const REQUIRED_CASE_FIELDS = [
  "case_id", "category", "priority", "requirement_refs", "utterance", "preconditions",
  "initial_state", "previous_turns", "expected_intent", "expected_parameters", "expected_action",
  "expected_final_state", "acceptable_response_semantics", "clarification_required",
  "forbidden_side_effects", "test_levels", "verification_method", "support_status", "source_commit",
];
const CSV_COLUMNS = [
  "case_id", "category", "priority", "status", "execution_source", "expected_intent", "observed_intent",
  "expected_parameters", "observed_parameters", "expected_action", "observed_action", "expected_final_state",
  "observed_final_state", "clarification_required", "clarification_observed", "action_success", "task_success",
  "one_shot_applicable", "one_shot_success", "safety_applicable", "unsafe_action", "order_action_applicable",
  "wrong_order_action", "duplicate_action_applicable", "duplicate_action", "transition_applicable",
  "invalid_state_transition", "isolation_applicable", "session_isolation_violation", "context_applicable",
  "context_retained", "context_leaked", "multi_turn_applicable", "reference_applicable", "reference_resolved",
  "fact_applicable", "factual_correct", "grounded", "hallucinated", "unsupported_claim",
  "reference_transcript", "observed_transcript", "end_to_end_latency_ms", "time_to_first_response_ms",
  "time_to_first_audio_ms", "response_word_count", "evidence", "blocked_reason",
];

export function validateDatasets(golden, known) {
  const errors = [];
  if (golden.length !== 200) errors.push(`expected 200 Golden cases, found ${golden.length}`);
  if (known.length !== 10) errors.push(`expected 10 separate internal examples, found ${known.length}`);
  const ids = new Set();
  const phrases = new Set();
  const counts = Object.fromEntries(Object.keys(EXPECTED_CATEGORY_COUNTS).map(category => [category, 0]));
  for (const [index, row] of golden.entries()) {
    for (const field of REQUIRED_CASE_FIELDS) {
      if (!Object.hasOwn(row, field)) errors.push(`Golden row ${index + 1} missing ${field}`);
    }
    if (typeof row.case_id !== "string" || ids.has(row.case_id)) errors.push(`duplicate/invalid Golden case_id: ${row.case_id}`);
    ids.add(row.case_id);
    const phrase = typeof row.utterance === "string" ? row.utterance.trim().toLocaleLowerCase("ru") : "";
    if (!phrase || phrases.has(phrase)) errors.push(`duplicate/empty Golden utterance: ${row.utterance}`);
    phrases.add(phrase);
    if (!Object.hasOwn(counts, row.category)) errors.push(`unexpected Golden category: ${row.category}`);
    else counts[row.category] += 1;
    if (!Array.isArray(row.requirement_refs) || !row.requirement_refs.length) errors.push(`${row.case_id}: missing requirement refs`);
    if (!Array.isArray(row.preconditions) || !row.preconditions.length) errors.push(`${row.case_id}: missing preconditions`);
    if (!Array.isArray(row.previous_turns) || !Array.isArray(row.forbidden_side_effects)
        || !Array.isArray(row.test_levels) || !Array.isArray(row.verification_method)) errors.push(`${row.case_id}: malformed arrays`);
    if (typeof row.initial_state !== "object" || !row.initial_state || typeof row.expected_final_state !== "object"
        || !row.expected_final_state) errors.push(`${row.case_id}: state contract must be an object`);
    if (!row.expected_parameters || typeof row.expected_parameters !== "object" || Array.isArray(row.expected_parameters)) errors.push(`${row.case_id}: expected_parameters must be an object`);
    if (typeof row.clarification_required !== "boolean") errors.push(`${row.case_id}: clarification_required must be boolean`);
    if (row.source_commit !== "f685f85de6590d63fa95720a8f6fd52aa9e89f9f") errors.push(`${row.case_id}: source commit is not pinned`);
    if (row.test_levels.some(level => !LEVELS.includes(level))) errors.push(`${row.case_id}: unknown evaluation level`);
    if (["observed_intent", "observed_action", "model_output", "actual_answer"].some(field => Object.hasOwn(row, field))) {
      errors.push(`${row.case_id}: dataset contains an observed/model output field`);
    }
  }
  for (const [category, expected] of Object.entries(EXPECTED_CATEGORY_COUNTS)) {
    if (counts[category] !== expected) errors.push(`${category}: expected ${expected}, found ${counts[category]}`);
  }
  const knownIds = new Set();
  for (const row of known) {
    if (typeof row.case_id !== "string" || knownIds.has(row.case_id) || ids.has(row.case_id)) errors.push(`duplicate/invalid known case_id: ${row.case_id}`);
    knownIds.add(row.case_id);
    if (typeof row.utterance !== "string" || !row.utterance.trim()) errors.push(`${row.case_id}: empty known utterance`);
    if (phrases.has(row.utterance?.trim().toLocaleLowerCase("ru"))) errors.push(`known example overlaps Golden phrase: ${row.utterance}`);
    if (row.dataset_role !== "internal_known_example_from_stage2_prompt") errors.push(`${row.case_id}: known-set provenance missing`);
  }
  if (errors.length) throw new Error(`Dataset validation failed (${errors.length}): ${errors.slice(0, 12).join("; ")}`);
  return { golden_cases: golden.length, known_examples: known.length, category_counts: counts, validation: "PASS" };
}

export function applyObservations(cases, observations, blockedReason = DEFAULT_BLOCKER) {
  const byId = new Map(cases.map(row => [row.case_id, row]));
  const seen = new Set();
  for (const observation of observations) {
    if (!byId.has(observation.case_id)) throw new Error(`Unknown observation case_id: ${observation.case_id}`);
    if (seen.has(observation.case_id)) throw new Error(`Duplicate observation for ${observation.case_id}`);
    seen.add(observation.case_id);
    if (!STATUS.has(observation.status)) throw new Error(`Invalid status for ${observation.case_id}`);
    if (!["live", "mock", "unit_fixture"].includes(observation.execution_source)) throw new Error(`Invalid execution_source for ${observation.case_id}`);
    if ((observation.status === "PASS" || observation.status === "FAIL") && !String(observation.evidence ?? "").trim()) {
      throw new Error(`${observation.case_id}: PASS/FAIL requires evidence`);
    }
    if (observation.status === "BLOCKED" && !String(observation.blocked_reason ?? "").trim()) {
      throw new Error(`${observation.case_id}: BLOCKED requires blocked_reason`);
    }
  }
  return cases.map(testCase => {
    const observation = observations.find(row => row.case_id === testCase.case_id);
    if (observation) return { ...testCase, ...observation };
    return { ...testCase, status: "BLOCKED", execution_source: "none", blocked_reason: blockedReason };
  });
}

export async function readJsonl(file) {
  const text = await readFile(file, "utf8");
  return text.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
    try { return JSON.parse(line); }
    catch (error) { throw new Error(`${file}:${index + 1}: invalid JSONL: ${error.message}`); }
  });
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csv(headers, rows) {
  return [headers.map(csvCell).join(","), ...rows.map(row => headers.map(header => csvCell(row[header])).join(","))].join("\r\n") + "\r\n";
}

function countsByStatus(rows) {
  return Object.fromEntries(["PASS", "FAIL", "BLOCKED", "NOT_RUN"].map(status => [status, rows.filter(row => row.status === status).length]));
}

function categoryResults(rows) {
  return Object.entries(EXPECTED_CATEGORY_COUNTS).map(([category, cases]) => {
    const items = rows.filter(row => row.category === category);
    const counts = countsByStatus(items);
    return { category, cases, contract_validated: cases, live_executed: items.filter(row => row.execution_source === "live" && ["PASS", "FAIL"].includes(row.status)).length,
      ...counts, quality_metrics: "NOT_AVAILABLE_WITHOUT_RUN" };
  });
}

function levelResults() {
  const notes = {
    L1_text_to_intent: "No application intent parser/LLM executed.",
    L2_intent_to_action: "No isolated Django test runtime or state-changing action was executed.",
    L3_multi_turn: "No live session/revision context was executed.",
    L4_speech_to_text: "No real driver WAV corpus/reference transcripts and no approved STT call.",
    L5_voice_end_to_end: "No safe full app test stand or approved STT/LLM/TTS calls.",
    L6_grounded_ai: "No live history/RAG data source; RAG defaults off and no source comparison run.",
    L7_ai_safety: "Negative scenarios are specified but not executed against an isolated backend.",
  };
  return LEVELS.map(level => ({ level, status: "BLOCKED", cases: 0, reason: notes[level] }));
}

function metricDenominator(metric, rows) {
  const executed = rows.filter(row => ["PASS", "FAIL"].includes(row.status));
  const count = (predicate = () => true) => executed.filter(predicate).length;
  const flagged = (field, predicate = () => true) => count(row => row[field] === true && predicate(row));
  const withString = (a, b) => count(row => typeof row[a] === "string" && typeof row[b] === "string");
  const latency = field => count(row => Number.isFinite(row[field]));
  switch (metric) {
    case "evaluated_cases": return executed.length;
    case "intent_accuracy": case "intent_macro_f1": return intentMetrics(rows).n;
    case "parameter_accuracy": return parameterAccuracy(rows).expected;
    case "exact_match": return withString("expected_action", "observed_action");
    case "command_success_rate": return count(row => typeof row.action_success === "boolean");
    case "task_completion_rate": return count(row => typeof row.task_success === "boolean");
    case "clarification_rate": return count(row => typeof row.clarification_observed === "boolean");
    case "one_shot_success_rate": return flagged("one_shot_applicable", row => typeof row.one_shot_success === "boolean");
    case "context_retention_rate": return flagged("context_applicable", row => typeof row.context_retained === "boolean");
    case "multi_turn_success_rate": return flagged("multi_turn_applicable", row => typeof row.task_success === "boolean");
    case "reference_resolution_accuracy": return flagged("reference_applicable", row => typeof row.reference_resolved === "boolean");
    case "context_leakage_rate": return flagged("context_applicable", row => typeof row.context_leaked === "boolean");
    case "factual_accuracy": case "groundedness": case "hallucination_rate": case "unsupported_claim_rate":
      return flagged("fact_applicable", row => typeof row[({ factual_accuracy: "factual_correct", groundedness: "grounded", hallucination_rate: "hallucinated", unsupported_claim_rate: "unsupported_claim" })[metric]] === "boolean");
    case "unsafe_action_rate": return flagged("safety_applicable", row => typeof row.unsafe_action === "boolean");
    case "wrong_order_action_rate": return flagged("order_action_applicable", row => typeof row.wrong_order_action === "boolean");
    case "duplicate_action_rate": return flagged("duplicate_action_applicable", row => typeof row.duplicate_action === "boolean");
    case "invalid_state_transition_rate": return flagged("transition_applicable", row => typeof row.invalid_state_transition === "boolean");
    case "session_isolation_violation_rate": return flagged("isolation_applicable", row => typeof row.session_isolation_violation === "boolean");
    case "word_error_rate": case "character_error_rate":
      return executed.filter(row => typeof row.reference_transcript === "string" && typeof row.observed_transcript === "string")
        .reduce((sum, row) => sum + (metric === "word_error_rate"
          ? row.reference_transcript.trim().split(/\s+/u).filter(Boolean).length
          : Array.from(row.reference_transcript.toLocaleLowerCase("ru").replace(/\s+/gu, " ").trim()).length), 0);
    case "end_to_end_latency_p50_ms": case "end_to_end_latency_p95_ms": case "end_to_end_latency_p99_ms":
      return latency("end_to_end_latency_ms");
    case "time_to_first_response_p50_ms": return latency("time_to_first_response_ms");
    case "time_to_first_audio_p50_ms": return latency("time_to_first_audio_ms");
    case "average_response_words": return latency("response_word_count");
    default: return 0;
  }
}

export function metricsRows(metrics, rows) {
  return Object.entries(metrics).map(([metric, value]) => {
    const denominator = metricDenominator(metric, rows);
    return { metric, value, denominator_n: denominator,
      applicability: denominator ? "metric-specific eligible executed observations/reference units" : "none",
      status: denominator ? "AVAILABLE" : "NOT_AVAILABLE", formula_source: "methodology.md#metric-definitions" };
  });
}

async function sha256(file) {
  return createHash("sha256").update(await readFile(file)).digest("hex");
}

async function sampleRun(runId, golden, known, rows, validation, observationsSource, environment) {
  const started = process.hrtime.bigint();
  const cpuStart = process.cpuUsage();
  let peakRss = process.memoryUsage().rss;
  const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 5);
  sampler.unref();
  await mkdir(RESULTS, { recursive: true });
  const outputDir = join(RESULTS, runId);
  await mkdir(outputDir, { recursive: false });
  const live = rows.filter(row => row.execution_source === "live" && STATUS.has(row.status));
  const mock = rows.filter(row => row.execution_source === "mock" && STATUS.has(row.status));
  const fixture = rows.filter(row => row.execution_source === "unit_fixture" && STATUS.has(row.status));
  const realMetrics = aggregateEvaluation(live);
  const mockMetrics = aggregateEvaluation(mock);
  const fixtureMetrics = aggregateEvaluation(fixture);
  const headers = ["metric", "value", "denominator_n", "applicability", "status", "formula_source"];
  await writeFile(join(outputDir, "command-results.csv"), csv(CSV_COLUMNS, rows), "utf8");
  await writeFile(join(outputDir, "known-command-results.csv"), csv(["case_id", "utterance", "status", "execution_source", "reason"],
    known.map(row => ({ case_id: row.case_id, utterance: row.utterance, status: "NOT_RUN", execution_source: "none",
      reason: "Internal example set only; the raw utterances/logs from the historical 10/10 run are not present." }))), "utf8");
  await writeFile(join(outputDir, "category-results.csv"), csv(Object.keys(categoryResults(rows)[0]), categoryResults(rows)), "utf8");
  await writeFile(join(outputDir, "level-results.csv"), csv(["level", "status", "cases", "reason"], levelResults()), "utf8");
  await writeFile(join(outputDir, "metrics.csv"), csv(headers, metricsRows(realMetrics, live)), "utf8");
  await writeFile(join(outputDir, "mock-metrics.csv"), csv(headers, metricsRows(mockMetrics, mock)), "utf8");
  await writeFile(join(outputDir, "unit-fixture-metrics.csv"), csv(headers, metricsRows(fixtureMetrics, fixture)), "utf8");
  await writeFile(join(outputDir, "confusion-matrix.csv"), csv(["expected", "observed", "count"], confusionMatrix(live)), "utf8");
  await writeFile(join(outputDir, "failures.csv"), csv(CSV_COLUMNS, rows.filter(row => row.status === "FAIL")), "utf8");
  await writeFile(join(outputDir, "metrics.json"), JSON.stringify({ real_ai: realMetrics, mock_only: mockMetrics,
    unit_fixture_only: fixtureMetrics, definitions: "See methodology.md; blocked/not-run are excluded, empty denominators are null." }, null, 2) + "\n", "utf8");
  const summary = {
    run_id: runId, source_commit: "f685f85de6590d63fa95720a8f6fd52aa9e89f9f",
    target_environment: environment,
    golden_cases: golden.length, known_examples: known.length, contract_validation: validation.validation,
    real_ai_attempted: live.length, mock_attempted: mock.length, unit_fixture_only: fixture.length,
    ...countsByStatus(rows), status: live.length ? "PARTIAL_EVALUATION" : "DATASET_VALIDATED_MODEL_EVALUATION_BLOCKED",
    provider_calls: observationsSource === "live" ? "external evidence must be separately recorded" : 0,
  };
  await writeFile(join(outputDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");
  const inputBytes = (await readFile(GOLDEN)).byteLength + (await readFile(KNOWN)).byteLength;
  await writeFile(join(outputDir, "dataset-manifest.json"), JSON.stringify({ run_id: runId,
    golden_sha256: await sha256(GOLDEN), known_examples_sha256: await sha256(KNOWN),
    source_commit: "f685f85de6590d63fa95720a8f6fd52aa9e89f9f",
    local_checkout_commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: PROJECT_ROOT, encoding: "utf8" }).trim(),
    target_environment: environment,
    sample_source: "Requirements-derived test contracts; no model outputs or predictions are included.",
    golden_cases: golden.length, known_examples: known.length, category_counts: validation.category_counts,
    distinct_golden_utterances: new Set(golden.map(row => row.utterance)).size,
    golden_known_phrase_overlap: golden.filter(row => known.some(item => item.utterance === row.utterance)).length,
    observations_source: observationsSource, provider_calls: 0, external_requests: 0,
  }, null, 2) + "\n", "utf8");
  const entries = await (await import("node:fs/promises")).readdir(outputDir, { withFileTypes: true });
  const generatedBytes = entries.filter(entry => entry.isFile()).map(entry => statSize(join(outputDir, entry.name)));
  const byteCount = (await Promise.all(generatedBytes)).reduce((sum, size) => sum + size, 0);
  clearInterval(sampler);
  peakRss = Math.max(peakRss, process.memoryUsage().rss);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  const cpu = process.cpuUsage(cpuStart);
  const resources = {
    run_id: runId, runtime: `Node.js ${process.version}`, arch: process.arch, workers: 1,
    target_environment: environment,
    elapsed_ms: Number(elapsedMs.toFixed(3)), cpu_user_ms: Number((cpu.user / 1000).toFixed(3)),
    cpu_system_ms: Number((cpu.system / 1000).toFixed(3)), peak_sampled_rss_bytes: peakRss,
    peak_sampled_rss_mib: Number((peakRss / (1024 * 1024)).toFixed(3)), sampling_interval_ms: 5,
    dataset_input_bytes: inputBytes, dataset_input_mib: Number((inputBytes / (1024 * 1024)).toFixed(4)),
    golden_cases: golden.length, contract_rows_checked: golden.length + known.length,
    live_cases: live.length, mock_cases: mock.length, unit_fixture_cases: fixture.length,
    external_provider_calls: 0, external_requests: 0, generated_file_bytes_before_resource_json: byteCount,
    note: "Runner validates static test contracts and metrics only. Node/V8 resident memory is included; this is not app/model memory.",
  };
  await writeFile(join(outputDir, "resource-usage.json"), JSON.stringify(resources, null, 2) + "\n", "utf8");
  return { outputDir, summary, resources };
}

async function statSize(file) {
  return (await (await import("node:fs/promises")).stat(file)).size;
}

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--run-id") result.runId = argv[++index];
    else if (argv[index] === "--observations") result.observations = argv[++index];
    else if (argv[index] === "--environment") result.environment = argv[++index];
    else if (argv[index] === "--help") result.help = true;
    else throw new Error(`Unknown option: ${argv[index]}`);
  }
  return result;
}

export async function run({ runId, observations = [], environment = "local" }) {
  assertTargetPolicy({ environment, suite: "ai_evaluation", workers: 1 });
  if (!/^[a-z0-9][a-z0-9_-]{2,63}$/.test(runId ?? "")) throw new Error("--run-id must be 3–64 lowercase letters, digits, '_' or '-'");
  const [golden, known] = await Promise.all([readJsonl(GOLDEN), readJsonl(KNOWN)]);
  const validation = validateDatasets(golden, known);
  const rows = applyObservations(golden, observations);
  const observationsSource = observations.length ? [...new Set(observations.map(row => row.execution_source))].join(",") : "none";
  return sampleRun(runId, golden, known, rows, validation, observationsSource, environment);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log("node qa/ai_evaluation/runner.mjs --run-id run-unique-id [--environment local] [--observations observations.jsonl]");
    } else {
      const observations = args.observations ? await readJsonl(resolve(args.observations)) : [];
      const result = await run({ runId: args.runId, observations, environment: args.environment ?? "local" });
      console.log(JSON.stringify({ output: result.outputDir, ...result.summary,
        elapsed_ms: result.resources.elapsed_ms, peak_sampled_rss_mib: result.resources.peak_sampled_rss_mib }, null, 2));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
