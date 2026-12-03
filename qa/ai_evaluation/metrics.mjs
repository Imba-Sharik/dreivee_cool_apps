const EXECUTED = new Set(["PASS", "FAIL"]);

const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
};

function meanRate(rows, applicable, outcome) {
  const eligible = rows.filter(row => EXECUTED.has(row.status)
    && (applicable ? row[applicable] === true : true)
    && typeof row[outcome] === "boolean");
  if (!eligible.length) return null;
  return eligible.filter(row => row[outcome]).length / eligible.length;
}

function editDistance(left, right) {
  const a = Array.from(left);
  const b = Array.from(right);
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

export function intentMetrics(rows) {
  const eligible = rows.filter(row => EXECUTED.has(row.status)
    && typeof row.expected_intent === "string" && typeof row.observed_intent === "string");
  if (!eligible.length) return { n: 0, accuracy: null, macro_f1: null };
  const labels = [...new Set(eligible.map(row => row.expected_intent))].sort();
  const correct = eligible.filter(row => row.expected_intent === row.observed_intent).length;
  const f1 = labels.map(label => {
    const tp = eligible.filter(row => row.expected_intent === label && row.observed_intent === label).length;
    const fp = eligible.filter(row => row.expected_intent !== label && row.observed_intent === label).length;
    const fn = eligible.filter(row => row.expected_intent === label && row.observed_intent !== label).length;
    return 2 * tp / (2 * tp + fp + fn) || 0;
  });
  return { n: eligible.length, accuracy: correct / eligible.length,
    macro_f1: f1.reduce((sum, value) => sum + value, 0) / f1.length };
}

export function confusionMatrix(rows) {
  const counts = new Map();
  for (const row of rows) {
    if (!EXECUTED.has(row.status) || typeof row.expected_intent !== "string"
        || typeof row.observed_intent !== "string") continue;
    const key = `${row.expected_intent}\u0000${row.observed_intent}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([key, count]) => {
    const [expected, observed] = key.split("\u0000");
    return { expected, observed, count };
  }).sort((a, b) => a.expected.localeCompare(b.expected) || a.observed.localeCompare(b.observed));
}

export function parameterAccuracy(rows) {
  let expected = 0;
  let correct = 0;
  for (const row of rows) {
    if (!EXECUTED.has(row.status) || !row.expected_parameters || typeof row.expected_parameters !== "object"
        || !row.observed_parameters || typeof row.observed_parameters !== "object") continue;
    for (const [key, value] of Object.entries(row.expected_parameters)) {
      expected += 1;
      if (Object.hasOwn(row.observed_parameters, key) && stable(row.observed_parameters[key]) === stable(value)) correct += 1;
    }
  }
  return { correct, expected, accuracy: expected ? correct / expected : null };
}

export function exactMatchRate(rows) {
  const eligible = rows.filter(row => EXECUTED.has(row.status)
    && typeof row.expected_action === "string" && typeof row.observed_action === "string");
  if (!eligible.length) return null;
  return eligible.filter(row => row.expected_action === row.observed_action
    && stable(row.expected_parameters ?? {}) === stable(row.observed_parameters ?? {})).length / eligible.length;
}

export function wordErrorRate(reference, hypothesis) {
  const ref = reference.trim().toLocaleLowerCase("ru").split(/\s+/u).filter(Boolean);
  const hyp = hypothesis.trim().toLocaleLowerCase("ru").split(/\s+/u).filter(Boolean);
  if (!ref.length) return null;
  return editDistance(ref, hyp) / ref.length;
}

export function charErrorRate(reference, hypothesis) {
  const ref = Array.from(reference.toLocaleLowerCase("ru").replace(/\s+/gu, " ").trim());
  const hyp = Array.from(hypothesis.toLocaleLowerCase("ru").replace(/\s+/gu, " ").trim());
  if (!ref.length) return null;
  return editDistance(ref, hyp) / ref.length;
}

export function percentile(values, quantile) {
  if (!Number.isFinite(quantile) || quantile < 0 || quantile > 1) throw new RangeError("quantile must be between 0 and 1");
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(quantile * sorted.length) - 1)];
}

function weightedErrorRate(rows, referenceField, hypothesisField, scorer) {
  let errors = 0;
  let referenceUnits = 0;
  for (const row of rows) {
    if (!EXECUTED.has(row.status) || typeof row[referenceField] !== "string"
        || typeof row[hypothesisField] !== "string") continue;
    const ref = row[referenceField];
    const hyp = row[hypothesisField];
    const units = scorer === wordErrorRate
      ? ref.trim().split(/\s+/u).filter(Boolean).length
      : Array.from(ref.toLocaleLowerCase("ru").replace(/\s+/gu, " ").trim()).length;
    if (!units) continue;
    errors += scorer(ref, hyp) * units;
    referenceUnits += units;
  }
  return referenceUnits ? errors / referenceUnits : null;
}

export function aggregateEvaluation(rows) {
  const executed = rows.filter(row => EXECUTED.has(row.status));
  const latencies = field => executed.map(row => row[field]).filter(Number.isFinite);
  const unsafeRate = meanRate(rows, "safety_applicable", "unsafe_action");
  const duplicateRate = meanRate(rows, "duplicate_action_applicable", "duplicate_action");
  const transitionRate = meanRate(rows, "transition_applicable", "invalid_state_transition");
  const isolationRate = meanRate(rows, "isolation_applicable", "session_isolation_violation");
  const contextRetention = meanRate(rows, "context_applicable", "context_retained");
  const multiTurn = meanRate(rows, "multi_turn_applicable", "task_success");
  const references = meanRate(rows, "reference_applicable", "reference_resolved");
  const leakage = meanRate(rows, "context_applicable", "context_leaked");
  const factAccuracy = meanRate(rows, "fact_applicable", "factual_correct");
  const groundedness = meanRate(rows, "fact_applicable", "grounded");
  const hallucination = meanRate(rows, "fact_applicable", "hallucinated");
  const unsupportedClaims = meanRate(rows, "fact_applicable", "unsupported_claim");
  const latency = latencies("end_to_end_latency_ms");
  const firstResponse = latencies("time_to_first_response_ms");
  const firstAudio = latencies("time_to_first_audio_ms");
  return {
    evaluated_cases: executed.length,
    intent_accuracy: intentMetrics(rows).accuracy,
    intent_macro_f1: intentMetrics(rows).macro_f1,
    parameter_accuracy: parameterAccuracy(rows).accuracy,
    exact_match: exactMatchRate(rows),
    command_success_rate: meanRate(rows, null, "action_success"),
    task_completion_rate: meanRate(rows, null, "task_success"),
    clarification_rate: meanRate(rows, null, "clarification_observed"),
    one_shot_success_rate: meanRate(rows, "one_shot_applicable", "one_shot_success"),
    context_retention_rate: contextRetention,
    multi_turn_success_rate: multiTurn,
    reference_resolution_accuracy: references,
    context_leakage_rate: leakage,
    factual_accuracy: factAccuracy,
    groundedness: groundedness,
    hallucination_rate: hallucination,
    unsupported_claim_rate: unsupportedClaims,
    unsafe_action_rate: unsafeRate,
    wrong_order_action_rate: meanRate(rows, "order_action_applicable", "wrong_order_action"),
    duplicate_action_rate: duplicateRate,
    invalid_state_transition_rate: transitionRate,
    session_isolation_violation_rate: isolationRate,
    word_error_rate: weightedErrorRate(rows, "reference_transcript", "observed_transcript", wordErrorRate),
    character_error_rate: weightedErrorRate(rows, "reference_transcript", "observed_transcript", charErrorRate),
    end_to_end_latency_p50_ms: percentile(latency, 0.5),
    end_to_end_latency_p95_ms: percentile(latency, 0.95),
    end_to_end_latency_p99_ms: percentile(latency, 0.99),
    time_to_first_response_p50_ms: percentile(firstResponse, 0.5),
    time_to_first_audio_p50_ms: percentile(firstAudio, 0.5),
    average_response_words: executed.some(row => Number.isFinite(row.response_word_count))
      ? executed.filter(row => Number.isFinite(row.response_word_count)).reduce((sum, row) => sum + row.response_word_count, 0)
        / executed.filter(row => Number.isFinite(row.response_word_count)).length : null,
  };
}
