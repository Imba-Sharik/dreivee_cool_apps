import assert from "node:assert/strict";
import { test } from "node:test";
import { baseSpeedScore, createLogEntry, logCsv, logRows, medianLatency, readDemoLog, responseLatency } from "../app/demo-log.ts";

test("exports the required seven CSV columns and measures actual spoken replies", t => {
  let stored;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => stored, setItem: (_, value) => { stored = value; } },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else delete globalThis.sessionStorage;
  });
  const speechEnd = Date.parse("2026-12-01T08:00:00.125Z");
  const turn = createLogEntry("command", speechEnd);
  turn.command("Подскажи, какой заказ лучше");
  turn.spoken('ТЦ «Туймаада». Используй "500", если подходит.', speechEnd + 825);
  turn.details({ action: "recommend", order_id: "market", bid: 500 });
  turn.spoken("Подача четыре минуты.", speechEnd + 2000);
  const failed = createLogEntry("failed", speechEnd + 4000);
  failed.command("Где больше заказов?");
  failed.timing({ outcome: "audio_blocked", elapsed_ms: 1000, capture_ms: 300 });
  const announcement = createLogEntry("auto", undefined, { action: "announce", order_id: "market", bid: 500 });
  announcement.spoken("Отклик отправлен.", speechEnd + 6500);
  const manual = createLogEntry("manual");
  manual.command("Метка конца речи неизвестна");
  manual.timing({ outcome: "stt_error", elapsed_ms: 1000, capture_ms: 300 });

  const log = readDemoLog();
  const rows = logRows(log);
  assert.deepEqual(rows.map(row => row.action), ["command", "recommend", "command", "announce"]);
  assert.equal(rows[0].order_id, "market");
  assert.equal(rows[1].real_ts, "2026-12-01T08:00:00.950Z");
  assert.equal(rows[1].ts, "2026-12-01 18:00:00");
  assert.deepEqual(log.entries.map(responseLatency), [825, undefined, undefined, undefined]);
  assert.equal(log.entries.at(-1).unmeasuredCommand, "Метка конца речи неизвестна");
  const csv = logCsv(log);
  assert.equal(csv.split("\r\n")[0], "ts,speaker,order_id,action,bid,text,real_ts");
  assert.match(csv, /"Подскажи, какой заказ лучше"/);
  assert.match(csv, /2026-12-01 08:00:00\.950\r\n/);
  assert.match(csv, /"ТЦ «Туймаада»\. Используй ""500"", если подходит\. Подача четыре минуты\."/);
  assert.doesNotMatch(csv, /Метка конца речи неизвестна/);
});

test("speed score uses the case thresholds and the measured median", () => {
  assert.equal(baseSpeedScore(medianLatency([])), undefined);
  assert.equal(medianLatency([1001, 1000]), 1000.5);
  for (const [ms, score] of [[1000, 20], [1000.5, 16], [1500, 16], [1501, 12], [2000, 12], [2001, 6], [3000, 6], [3001, 0]]) {
    assert.equal(baseSpeedScore(ms), score);
  }
});

test("competition CSV expands multi-order speech, filters bids and stops at minute ten", () => {
  const start = Date.parse("2026-12-04T08:00:00.000Z");
  const csv = logCsv({
    competition: true, start, shiftStart: "2025-12-22 07:55:00", shiftEnd: "2025-12-22 08:05:00",
    entries: [{
      id: "two-orders",
      driver: { speaker: "driver", action: "command", order_id: "00101", bid: 500, verifiedBid: true,
        text: "Предложи пятьсот рублей", real: start + 113 },
      assistantSegments: [
        { speaker: "assistant", action: "info", order_id: "00101", order_ids: ["00101", "102"], bid: 500,
          text: 'Тариф "500", рядом', real: start + 750 },
        { speaker: "assistant", action: "info", order_id: "102", bid: 500,
          text: "Подача 500 метров, всего 7 минут", real: start + 900 },
        { speaker: "assistant", action: "info", text: "Вне окна", real: start + 600000 },
      ],
    }],
  });
  assert.deepEqual(csv.trimEnd().split("\r\n").slice(1), [
    "2025-12-22 07:55:00,driver,00101,command,500,Предложи пятьсот рублей,2026-12-04 08:00:00.113",
    '2025-12-22 07:55:00,assistant,00101,info,500,"Тариф ""500"", рядом",2026-12-04 08:00:00.750',
    '2025-12-22 07:55:00,assistant,102,info,500,"Тариф ""500"", рядом",2026-12-04 08:00:00.750',
    '2025-12-22 07:55:00,assistant,102,info,,"Подача 500 метров, всего 7 минут",2026-12-04 08:00:00.900',
  ]);
});
