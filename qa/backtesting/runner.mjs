import { createReadStream } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { cpus } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import readline from "node:readline";
import { assertTargetPolicy } from "../environment-guard.mjs";

export const PICKUP_SPEED_M_PER_MINUTE = 333;
export const MIN_GROSS_RUBLES_PER_HOUR = 600;
export const SHIFT_IDS = ["34176", "65266", "70736"];
export const DECISION_FEATURES = ["ts", "order_ids", "pickup_m", "created_ts", "passenger_price", "recommended_price", "trip_duration_s"];
export const FORBIDDEN_FEATURES = ["final_price", "status", "cancel_ts", "outcome", "accept_ts", "done_ts", "shift_earnings", "future_zone_demand"];

const ROOT = dirname(fileURLToPath(import.meta.url));
const PROJECT_QA = resolve(ROOT, "..");
const FIXTURES = join(ROOT, "fixtures", "exp01");

export function parseCsvLine(line) {
  const text = line.replace(/\r?\n$/, "");
  const fields = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i += 1; }
      else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      fields.push(field); field = "";
    } else field += ch;
  }
  if (quoted) throw new Error("Unclosed CSV quote");
  fields.push(field);
  return fields;
}

export function csvRecord(values) {
  return values.map(value => {
    if (value === null || value === undefined) return "";
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }).join(",");
}

async function readCsv(filePath) {
  const rows = [];
  const hash = createHash("sha256");
  let byteLength = 0;
  const input = createReadStream(filePath);
  input.on("data", chunk => { hash.update(chunk); byteLength += chunk.length; });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  let headers = null;
  for await (const line of lines) {
    if (headers === null) { headers = parseCsvLine(line); continue; }
    if (line === "") continue;
    const values = parseCsvLine(line);
    if (values.length !== headers.length) throw new Error(`${filePath}: CSV field count ${values.length} != ${headers.length}`);
    const row = Object.create(null);
    for (let i = 0; i < headers.length; i += 1) row[headers[i]] = values[i];
    rows.push(row);
  }
  return { headers: headers ?? [], rows, byteLength, sha256: hash.digest("hex") };
}

export function tripMinutes(durationSeconds) {
  const value = Number(durationSeconds);
  return Number.isFinite(value) ? Math.max(1, Math.ceil(value / 60)) : 1;
}

export function pickupMinutes(distanceMetres) {
  const value = Number(distanceMetres);
  return Number.isFinite(value) ? Math.max(1, Math.ceil(value / PICKUP_SPEED_M_PER_MINUTE)) : 1;
}

export function potentialHourly(order) {
  const minutes = Math.max(1, Number(order.pickupMinutes) + Number(order.tripMinutes));
  return Number(order.fare) * 60 / minutes;
}

export function isDuplicateFrame(at, candidates, seen) {
  const signature = `${at}|${candidates.map(item => `${item.id}:${item.pickupM}`).join(";")}`;
  if (seen.has(signature)) return true;
  seen.add(signature);
  return false;
}

export function counterLimit(fare, suggestedFare) {
  const ceiling = Math.floor(Number(fare) * 115 / 100);
  return Number(suggestedFare) > Number(fare) ? Math.min(Number(suggestedFare), ceiling) : ceiling;
}

function numericIdCompare(a, b) {
  const difference = Number(a.id) - Number(b.id);
  return Number.isFinite(difference) && difference !== 0 ? difference : String(a.id).localeCompare(String(b.id));
}

function maxBy(items, score) {
  let best = null;
  let bestScore = -Infinity;
  for (const item of items) {
    const value = score(item);
    if (value > bestScore || (value === bestScore && best && numericIdCompare(item, best) < 0)) {
      best = item; bestScore = value;
    }
  }
  return best;
}

export function baselineA(items) { return maxBy(items, item => item.fare); }
export function baselineB(items) {
  return [...items].sort((a, b) => a.pickupM - b.pickupM || numericIdCompare(a, b))[0] ?? null;
}
export function baselineC(items) { return maxBy(items, potentialHourly); }

function matchesPickup(mode, order) {
  const maxMinutes = mode.max_pickup;
  const maxMetres = mode.max_pickup_m;
  return ((!maxMinutes || order.pickupMinutes <= maxMinutes)
    && (!maxMetres || (order.pickupM !== null && order.pickupM <= maxMetres)));
}

export function currentPolicy(items, mode = {}) {
  const eligible = [];
  for (const order of items) {
    const price = Math.max(order.fare, Number(mode.min_fare) || 0);
    if (price > order.counterLimit || !matchesPickup(mode, order)) continue;
    // Historical replay rows have no geographic point. Without a zone/home preference,
    // the source work_area.matches() policy returns true.
    if (mode.work_area || mode.home_direction) continue;
    const hourly = potentialHourly(order);
    if (hourly < MIN_GROSS_RUBLES_PER_HOUR) continue;
    eligible.push({ id: order.id, hourly, price, order });
  }
  // Python's stable sort retains original feed order for exact score ties.
  return eligible.sort((a, b) => b.hourly - a.hourly);
}

export function select(strategy, items, mode = {}) {
  if (!items.length) return null;
  if (strategy === "A") return baselineA(items);
  if (strategy === "B") return baselineB(items);
  if (strategy === "C") return baselineC(items);
  if (strategy === "D" || strategy === "E") return currentPolicy(items, mode)[0]?.order ?? null;
  throw new Error(`Unknown strategy ${strategy}`);
}

async function loadSample(shiftId) {
  const folder = join(FIXTURES, shiftId);
  const metadata = JSON.parse(await readFile(join(folder, "sample.json"), "utf8"));
  const [ordersCsv, feedCsv] = await Promise.all([
    readCsv(join(folder, "orders.csv")), readCsv(join(folder, "feed_snapshots.csv")),
  ]);
  const forbidden = [...new Set([...ordersCsv.headers, ...feedCsv.headers])]
    .filter(field => FORBIDDEN_FEATURES.includes(field));
  const orders = new Map();
  let duplicateOrderRows = 0;
  for (const row of ordersCsv.rows) {
    if (orders.has(row.order_id)) { duplicateOrderRows += 1; continue; }
    // Explicit projection: no closed outcome fields are copied into a decision record.
    const order = {
      id: row.order_id,
      createdTs: row.created_ts,
      fromZone: row.from_zone,
      toZone: row.to_zone,
      fare: Number(row.passenger_price),
      recommendedPrice: row.recommended_price === "" ? Number(row.passenger_price) : Number(row.recommended_price),
      tripDurationS: Number(row.trip_duration_s),
    };
    if (!Number.isFinite(order.fare) || !Number.isFinite(order.tripDurationS)) continue;
    order.tripMinutes = tripMinutes(order.tripDurationS);
    order.counterLimit = counterLimit(order.fare, order.recommendedPrice);
    orders.set(order.id, order);
  }

  const events = [];
  const issues = { positionMismatchRows: 0, missingOrderPositions: 0, futureCreatedPositions: 0,
    invalidCandidatePositions: 0, duplicateOrderIdsWithinFrame: 0, exactDuplicateFrames: 0,
    rawFrames: feedCsv.rows.length, rawCandidatePositions: 0, framesWithAtLeastTwoCandidates: 0 };
  const seen = new Set();
  const startMs = Date.parse(metadata.start.replace(" ", "T"));
  for (const row of feedCsv.rows) {
    const ids = row.order_ids ? row.order_ids.split(";") : [];
    const distances = row.pickup_m ? row.pickup_m.split(";") : [];
    issues.rawCandidatePositions += ids.length;
    if (ids.length !== distances.length) { issues.positionMismatchRows += 1; continue; }
    const tsMs = Date.parse(row.ts.replace(" ", "T"));
    if (!Number.isFinite(tsMs) || !Number.isFinite(startMs)) throw new Error(`Invalid local timestamp in shift ${shiftId}`);
    const candidates = [];
    const idsSeen = new Set();
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      const distance = Number(distances[i]);
      if (idsSeen.has(id)) { issues.duplicateOrderIdsWithinFrame += 1; continue; }
      idsSeen.add(id);
      const source = orders.get(id);
      if (!source) { issues.missingOrderPositions += 1; continue; }
      if (source.createdTs > row.ts) { issues.futureCreatedPositions += 1; continue; }
      if (!(source.fare > 0) || !(source.tripDurationS > 0) || !Number.isFinite(distance) || distance < 0) {
        issues.invalidCandidatePositions += 1; continue;
      }
      candidates.push({ ...source, pickupM: distance, pickupMinutes: pickupMinutes(distance) });
    }
    if (candidates.length < 2) continue;
    issues.framesWithAtLeastTwoCandidates += 1;
    if (isDuplicateFrame(row.ts, candidates, seen)) { issues.exactDuplicateFrames += 1; continue; }
    events.push({ shiftId, at: row.ts, relativeSeconds: (tsMs - startMs) / 1000, candidates });
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return { shiftId, metadata, events, orders: ordersCsv.rows.length, orderKeys: new Set(orders.keys()),
    issues, csv: { orders: { bytes: ordersCsv.byteLength, sha256: ordersCsv.sha256, rows: ordersCsv.rows.length },
      feed: { bytes: feedCsv.byteLength, sha256: feedCsv.sha256, rows: feedCsv.rows.length } },
    inputHeaders: { orders: ordersCsv.headers, feed: feedCsv.headers }, forbidden };
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function mean(values) { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; }
function round(value, digits = 4) { return value === null || !Number.isFinite(value) ? null : Number(value.toFixed(digits)); }
function csvText(headers, rows) { return [csvRecord(headers), ...rows.map(row => csvRecord(headers.map(key => row[key])))].join("\r\n") + "\r\n"; }

function summarize(strategy, events, mode = {}) {
  const selected = events.map(event => select(strategy, event.candidates, mode)).filter(Boolean);
  const hourly = selected.map(potentialHourly);
  const fares = selected.map(item => item.fare);
  const pickup = selected.map(item => item.pickupM);
  const pickupMin = selected.map(item => item.pickupMinutes);
  const tripMin = selected.map(item => item.tripMinutes);
  return {
    strategy, decision_snapshots: events.length, recommendations: selected.length,
    abstentions: events.length - selected.length,
    abstention_rate: events.length ? (events.length - selected.length) / events.length : null,
    selected_mean_fare_rub: mean(fares), selected_median_fare_rub: median(fares),
    selected_mean_pickup_m: mean(pickup), selected_mean_pickup_minutes: mean(pickupMin),
    selected_mean_trip_minutes: mean(tripMin),
    selected_mean_potential_gross_rub_per_hour: mean(hourly),
    selected_median_potential_gross_rub_per_hour: median(hourly),
  };
}

function decisions(events) {
  const result = [];
  for (const event of events) {
    for (const strategy of ["A", "B", "C", "D", "E"]) {
      const selected = select(strategy, event.candidates);
      result.push({ shift_id: event.shiftId, ts: event.at, strategy,
        order_id: selected?.id ?? "", fare_rub: selected?.fare ?? "",
        pickup_m: selected?.pickupM ?? "", pickup_minutes: selected?.pickupMinutes ?? "",
        trip_minutes: selected?.tripMinutes ?? "",
        potential_gross_rub_per_hour: selected ? round(potentialHourly(selected), 2) : "",
        abstained: selected ? "false" : "true" });
    }
  }
  return result;
}

function pairwise(eventsByShift) {
  const rows = [];
  for (const [sample, events] of eventsByShift) {
    for (const [index, a] of ["A", "B", "C", "D", "E"].entries()) {
      for (const b of ["A", "B", "C", "D", "E"].slice(index + 1)) {
        let changed = 0, oneAbstained = 0, bothSelected = 0;
        for (const event of events) {
          const x = select(a, event.candidates), y = select(b, event.candidates);
          if ((x?.id ?? null) !== (y?.id ?? null)) changed += 1;
          if (!x || !y) oneAbstained += 1; else bothSelected += 1;
        }
        rows.push({ sample, strategy_a: a, strategy_b: b, decision_snapshots: events.length,
          both_selected: bothSelected, at_least_one_abstained: oneAbstained,
          changed_decisions: changed, changed_decision_rate: events.length ? changed / events.length : null });
      }
    }
  }
  return rows;
}

function mulberry32(seed) {
  return function next() {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function blindSheet(samples, seed = 20261202, perShift = 10) {
  const rows = [];
  let caseNo = 0;
  const allIds = samples.map(sample => sample.shiftId).sort();
  allIds.forEach((shiftId, shiftIndex) => {
    const events = samples.find(sample => sample.shiftId === shiftId).events;
    const random = mulberry32(seed + Number(shiftId));
    const indices = events.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1)); [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    for (const event of indices.slice(0, Math.min(perShift, indices.length)).map(i => events[i]).sort((a, b) => a.relativeSeconds - b.relativeSeconds)) {
      caseNo += 1;
      event.candidates.forEach((candidate, candidateIndex) => rows.push({
        case_id: `C${String(caseNo).padStart(3, "0")}`,
        candidate_id: `OPTION-${String(candidateIndex + 1).padStart(2, "0")}`,
        event_offset_seconds: round(event.relativeSeconds, 0),
        fare_rub: candidate.fare, pickup_m: candidate.pickupM,
        trip_duration_s: candidate.tripDurationS, from_zone: candidate.fromZone, to_zone: candidate.toZone,
        driver_profile: "not present in source sample",
        admissibility_rater_a: "", attractiveness_rater_a: "", preference_fit_rater_a: "not_evaluable",
        reason_rater_a: "", admissibility_rater_b: "", attractiveness_rater_b: "",
        preference_fit_rater_b: "not_evaluable", reason_rater_b: "", adjudicated_label: "", adjudication_reason: "",
      }));
    }
  });
  return rows;
}

function parseArgs(argv) {
  const args = { runId: null, environment: "local" };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === "--run-id") args.runId = argv[++i];
    else if (argv[i] === "--environment") args.environment = argv[++i];
    else throw new Error(`Unknown argument ${argv[i]}`);
  }
  return args;
}

export async function run({ runId, environment = "local" }) {
  const targetPolicy = assertTargetPolicy({ environment, suite: "backtesting", workers: 1, historicalData: true });
  if (!runId || !/^[a-zA-Z0-9._-]+$/.test(runId)) throw new Error("Pass a safe, unique --run-id");
  const output = resolve(ROOT, "results", runId);
  if (!output.startsWith(resolve(ROOT, "results") + sep)) throw new Error("Output path escaped QA results folder");
  const outputRelative = resolve(output);
  const qaPath = resolve(PROJECT_QA);
  if (!outputRelative.startsWith(qaPath + sep)) throw new Error("Output path escaped qa/");
  const started = process.hrtime.bigint();
  const cpuStarted = process.cpuUsage();
  let peakRss = process.memoryUsage().rss;
  const rssTimer = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 10);
  const samples = [];
  const manifestSamples = [];
  try {
    for (const id of SHIFT_IDS) {
      const sample = await loadSample(id);
      samples.push(sample);
      manifestSamples.push({ shift_id: Number(id), start: sample.metadata.start, end: sample.metadata.end,
        valid_decision_snapshots: sample.events.length, order_rows: sample.orders,
        input_headers: sample.inputHeaders, forbidden_columns_seen: sample.forbidden,
        issues: sample.issues, files: sample.csv });
    }
  } catch (error) { clearInterval(rssTimer); throw error; }
  const eventsByShift = samples.map(sample => [String(sample.shiftId), sample.events]);
  const summaryRows = [];
  for (const sample of samples) {
    for (const strategy of ["A", "B", "C", "D", "E"]) {
      const metrics = summarize(strategy, sample.events);
      summaryRows.push({ sample: String(sample.shiftId), ...metrics });
    }
  }
  const allEvents = samples.flatMap(sample => sample.events);
  for (const strategy of ["A", "B", "C", "D", "E"]) {
    summaryRows.push({ sample: "ALL_3_EXP01", ...summarize(strategy, allEvents) });
  }
  const allBytes = samples.reduce((sum, sample) => sum + sample.csv.feed.bytes + sample.csv.orders.bytes, 0);
  const allFrames = samples.reduce((sum, sample) => sum + sample.issues.rawFrames, 0);
  const allCandidates = samples.reduce((sum, sample) => sum + sample.issues.rawCandidatePositions, 0);
  const uniqueOrderIds = new Set(samples.flatMap(sample => [...sample.orderKeys]));
  const crossShiftOrderOverlap = samples.flatMap((sample, i) => samples.slice(i + 1).flatMap(other =>
    [...sample.orderKeys].filter(id => other.orderKeys.has(id)).map(id => `${sample.shiftId}:${other.shiftId}:${id}`)));
  const noDuplicateShiftIds = new Set(samples.map(sample => sample.shiftId)).size === samples.length;
  const blindRows = blindSheet(samples);

  await mkdir(dirname(output), { recursive: true });
  await mkdir(output, { recursive: false });
  const summaryHeaders = ["sample", "strategy", "decision_snapshots", "recommendations", "abstentions", "abstention_rate",
    "selected_mean_fare_rub", "selected_median_fare_rub", "selected_mean_pickup_m", "selected_mean_pickup_minutes",
    "selected_mean_trip_minutes", "selected_mean_potential_gross_rub_per_hour", "selected_median_potential_gross_rub_per_hour"];
  await writeFile(join(output, "summary.csv"), csvText(summaryHeaders, summaryRows), "utf8");
  const comparisonRows = pairwise(eventsByShift);
  const overallPairs = pairwise([["ALL_3_EXP01", allEvents]]);
  comparisonRows.push(...overallPairs);
  const comparisonHeaders = ["sample", "strategy_a", "strategy_b", "decision_snapshots", "both_selected", "at_least_one_abstained", "changed_decisions", "changed_decision_rate"];
  await writeFile(join(output, "comparison.csv"), csvText(comparisonHeaders, comparisonRows), "utf8");
  const decisionRows = decisions(allEvents);
  const decisionHeaders = ["shift_id", "ts", "strategy", "order_id", "fare_rub", "pickup_m", "pickup_minutes", "trip_minutes", "potential_gross_rub_per_hour", "abstained"];
  await writeFile(join(output, "decisions.csv"), csvText(decisionHeaders, decisionRows), "utf8");
  const blindHeaders = Object.keys(blindRows[0] ?? { case_id: "" });
  await writeFile(join(output, "blind-sample.csv"), csvText(blindHeaders, blindRows), "utf8");

  const datasetManifest = {
    target_environment: targetPolicy.environment,
    algorithm_commit: "f685f85de6590d63fa95720a8f6fd52aa9e89f9f",
    source_algorithm: "backend/voice/order_scoring.py; isolated no-preference JS port",
    source_algorithm_git_blob_sha: JSON.parse(await readFile(join(dirname(FIXTURES), "exp01-source-manifest.json"), "utf8")).source.git_blob_sha,
    selection: "Three pre-existing EXP-01 demo fragments; exploratory reproduction only; same calendar date; not held out.",
    seed_for_blind_calibration_sheet: 20261202,
    blind_cases_per_fragment: 10,
    independent_labels_available: false,
    sample_count: samples.length, decision_snapshot_count: allEvents.length, raw_snapshot_count: allFrames,
    candidate_positions: allCandidates, unique_order_rows: uniqueOrderIds.size,
    distinct_shift_ids: noDuplicateShiftIds,
    cross_shift_order_overlap_count: crossShiftOrderOverlap.length,
    cross_shift_order_overlap_examples: crossShiftOrderOverlap.slice(0, 20),
    samples: manifestSamples,
    leakage_feature_allowlist: DECISION_FEATURES,
    forbidden_features: FORBIDDEN_FEATURES,
  };
  await writeFile(join(output, "dataset-manifest.json"), JSON.stringify(datasetManifest, null, 2) + "\n", "utf8");
  const leakage = [
    "# Leakage and data checks",
    "",
    `- Algorithm commit is pinned to master f685f85de6590d63fa95720a8f6fd52aa9e89f9f.`,
    `- Decision feature allowlist: ${DECISION_FEATURES.join(", ")}.`,
    `- Forbidden feature headers observed: ${samples.reduce((n, sample) => n + sample.forbidden.length, 0)}. Closed outcomes are not projected into candidate objects.`,
    `- Future-created candidate positions rejected: ${samples.reduce((n, sample) => n + sample.issues.futureCreatedPositions, 0)}.`,
    `- Position-list length mismatches: ${samples.reduce((n, sample) => n + sample.issues.positionMismatchRows, 0)}; missing order positions: ${samples.reduce((n, sample) => n + sample.issues.missingOrderPositions, 0)}.`,
    `- Exact same-time duplicate frames skipped: ${samples.reduce((n, sample) => n + sample.issues.exactDuplicateFrames, 0)}. Repeated snapshots at different times remain separate decision moments but are clustered by shift for interpretation.`,
    `- Distinct shift IDs: ${noDuplicateShiftIds ? "PASS" : "FAIL"}; cross-shift order ID overlap: ${crossShiftOrderOverlap.length}.`,
    `- Temporal split: NOT RUN. The three known fragments are all marked exploratory; no calibration or holdout set is claimed.`,
    "- Prefix invariance: covered by deterministic test cases in tests/scoring.test.mjs; no future snapshot is passed into a per-event selector.",
    `- Stale/deadline availability: NOT EVALUATED. These EXP-01 fixtures omit smart notifications and do not provide an independent live-state oracle.`,
    `- Precision/recall/F1 and missed-opportunity rate: NOT AVAILABLE without independent human labels.`,
    "",
  ].join("\n");
  await writeFile(join(output, "leakage-check.md"), leakage, "utf8");
  const fileList = await readdir(output);
  const generatedBytes = (await Promise.all(fileList.map(async name => (await stat(join(output, name))).size))).reduce((a, b) => a + b, 0);
  clearInterval(rssTimer);
  peakRss = Math.max(peakRss, process.memoryUsage().rss);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  const cpu = process.cpuUsage(cpuStarted);
  const resource = {
    run_id: runId, runtime: `Node.js ${process.version}`, process_arch: process.arch, cpu_count_visible: cpus().length,
    target_environment: targetPolicy.environment,
    workers: 1, elapsed_ms: round(elapsedMs, 3), cpu_user_ms: round(cpu.user / 1000, 3),
    cpu_system_ms: round(cpu.system / 1000, 3), peak_sampled_rss_bytes: peakRss,
    peak_sampled_rss_mib: round(peakRss / (1024 * 1024), 3), rss_sampling_interval_ms: 10,
    raw_snapshot_rows: allFrames, candidate_positions: allCandidates, valid_decision_snapshots: allEvents.length,
    input_csv_bytes: allBytes, input_mib: round(allBytes / 1024 / 1024, 4),
    snapshots_per_second: round(allEvents.length / Math.max(elapsedMs / 1000, 0.000001), 2),
    generated_file_bytes_before_resource_json: generatedBytes,
    note: "Peak RSS sampled inside Node process; includes V8 runtime. This is a tiny sample experiment, not a full-archive benchmark.",
  };
  await writeFile(join(output, "resource-usage.json"), JSON.stringify(resource, null, 2) + "\n", "utf8");
  const overall = summaryRows.filter(row => row.sample === "ALL_3_EXP01");
  return { runId, output, algorithmCommit: datasetManifest.algorithm_commit, samples: samples.map(s => ({ shiftId: s.shiftId,
    start: s.metadata.start, end: s.metadata.end, rawFrames: s.issues.rawFrames, events: s.events.length,
    candidates: s.issues.rawCandidatePositions, issues: s.issues })), overall, pairwise: overallPairs,
    resource, overlap: { count: crossShiftOrderOverlap.length, examples: crossShiftOrderOverlap.slice(0, 10) },
    blindCases: new Set(blindRows.map(row => row.case_id)).size };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await run(parseArgs(process.argv)), null, 2)); }
  catch (error) { console.error(error?.stack ?? String(error)); process.exitCode = 1; }
}
