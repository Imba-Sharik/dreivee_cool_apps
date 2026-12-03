import test from "node:test";
import assert from "node:assert/strict";
import {
  DECISION_FEATURES, FORBIDDEN_FEATURES, baselineA, baselineB,
  baselineC, counterLimit, csvRecord, currentPolicy, parseCsvLine,
  isDuplicateFrame, potentialHourly, select, tripMinutes,
} from "../runner.mjs";

const order = (id, fare, pickupM, durationS, recommendedPrice = fare) => ({
  id: String(id), fare, pickupM, tripDurationS: durationS, recommendedPrice,
  pickupMinutes: Math.max(1, Math.ceil(pickupM / 333)),
  tripMinutes: tripMinutes(durationS),
  counterLimit: counterLimit(fare, recommendedPrice),
});

test("CSV parser honors commas and escaped quotes", () => {
  assert.deepEqual(parseCsvLine('id,text\n'), ["id", "text"]);
  assert.deepEqual(parseCsvLine('1,"a,b"'), ["1", "a,b"]);
  assert.deepEqual(parseCsvLine('1,"say ""go"""'), ["1", 'say "go"']);
});

test("A, B and C choose expected ties and monotonic inputs", () => {
  const candidates = [order(22, 400, 900, 600), order(11, 400, 500, 600)];
  assert.equal(baselineA(candidates).id, "11");
  assert.equal(baselineB(candidates).id, "11");
  assert.equal(baselineC(candidates).id, "11");
  assert.ok(potentialHourly(order(1, 600, 500, 300)) > potentialHourly(order(1, 500, 500, 300)));
  assert.ok(potentialHourly(order(1, 500, 500, 300)) > potentialHourly(order(1, 500, 1000, 300)));
  assert.ok(potentialHourly(order(1, 500, 500, 300)) > potentialHourly(order(1, 500, 500, 600)));
});

test("current policy applies source floor/counteroffer ceiling and preserves base fare score", () => {
  assert.equal(counterLimit(500, 700), 575);
  assert.equal(counterLimit(500, 450), 575);
  const low = order(1, 100, 500, 900, 100);
  assert.equal(currentPolicy([low], {}).length, 0); // below 600 rub/hour
  const allowed = order(2, 700, 500, 300, 800);
  assert.equal(currentPolicy([allowed], {})[0].id, "2");
  const withMinFare = currentPolicy([allowed], { min_fare: 780 })[0];
  assert.equal(withMinFare.hourly, potentialHourly(allowed));
  assert.equal(withMinFare.price, 780);
  assert.equal(currentPolicy([allowed], { max_pickup: 1 }).length, 0);
  assert.equal(currentPolicy([allowed], { max_pickup_m: 100 }).length, 0);
});

test("an absent order cannot be recommended and malformed duration is handled", () => {
  const available = [order(1, 700, 500, 300)];
  assert.equal(select("C", available)?.id, "1");
  assert.equal(select("C", available.filter(item => item.id !== "1")), null);
  assert.equal(tripMinutes(0), 1);
  assert.equal(tripMinutes(-1), 1);
});

test("future-only fields are excluded from decision feature allowlist", () => {
  for (const field of FORBIDDEN_FEATURES) assert.equal(DECISION_FEATURES.includes(field), false, field);
  const base = order(1, 700, 500, 300);
  const contaminated = { ...base, final_price: 1, status: "cancelled", cancel_ts: "2099-01-01", outcome: "done" };
  assert.equal(select("D", [base])?.id, select("D", [contaminated])?.id);
  assert.equal(potentialHourly(base), potentialHourly(contaminated));
});

test("prefix decisions ignore future rows and exact duplicate frames do not inflate counts", () => {
  const current = [order(1, 700, 500, 300), order(2, 500, 200, 300)];
  const before = select("C", current)?.id;
  const future = [...current, order(3, 5000, 0, 60)];
  assert.equal(select("C", future.slice(0, current.length))?.id, before);
  const seen = new Set();
  assert.equal(isDuplicateFrame("2025-01-01 10:00:00", current, seen), false);
  assert.equal(isDuplicateFrame("2025-01-01 10:00:00", current, seen), true);
  assert.equal(isDuplicateFrame("2025-01-01 10:00:01", current, seen), false);
  assert.equal(csvRecord(["x,y", 'say "go"']), '"x,y","say ""go"""');
});
