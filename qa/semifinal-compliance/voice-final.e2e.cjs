const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");
const ts = require("typescript");
const [clip] = require("../../frontend/public/voice/greetings.json");

const origin = "http://localhost:3181";
const root = join(__dirname, "../..");
const fullWindow = process.env.VOICE_QA_WALL_END === "1";
const interruptAdvice = process.env.VOICE_QA_INTERRUPT === "1";
const multiOrder = process.env.VOICE_QA_MULTI === "1";
const wordBid = process.env.VOICE_QA_WORD_BID === "1";
const output = process.env.VOICE_QA_ARTIFACT_DIR || __dirname;
const stage53 = process.env.VOICE_QA_ARTIFACT_DIR || join(__dirname, "stage-05-03");

test("final shift recommends twice with microphone active and binds the bid to the audible order",
  { timeout: fullWindow ? 660000 : 60000 }, async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const files = {
      zone_distances: readFileSync(join(root, "data/zone_distances.csv"), "utf8"),
      feed_snapshots: multiOrder
        ? "ts,order_ids,pickup_m,driver_zone\n2025-12-01 10:00:00,101;102,300;300,20\n"
        : "ts,order_ids,pickup_m,driver_zone\n2025-12-01 10:00:00,101,300,20\n2025-12-01 10:00:08,102,300,20\n",
      smart_notifications: "sent_ts,order_id,pickup_m,price\n",
      orders: "order_id,created_ts,from_zone,to_zone,passenger_price,recommended_price,trip_duration_s\n" +
        "101,2025-12-01 09:59:59,20,29,500,500,180\n" +
        `102,2025-12-01 ${multiOrder ? "09:59:59" : "10:00:08"},20,30,550,550,180\n`,
    };
    const pack = Object.fromEntries(Object.entries(files).map(([name, csv]) =>
      [name, { name: name + ".csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]));
    const upload = await page.request.post(origin + "/api/demo/replay/final/", { multipart: pack });
    assert.equal(upload.status(), 201, await upload.text());
    const prepared = await upload.json();
    assert.equal(prepared.state.replay.started_at, null);
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async constraints => {
        if (constraints.audio?.channelCount === 1) throw new DOMException("Wake test is separate", "NotAllowedError");
        const context = window.voiceQaContext ??= new AudioContext();
        await context.resume();
        const tone = context.createOscillator();
        const gain = context.createGain();
        const stream = context.createMediaStreamDestination();
        gain.gain.value = 0;
        tone.connect(gain).connect(stream);
        tone.start();
        window.voiceQaGain = gain.gain;
        return stream.stream;
      };
    });
    const syntheses = [];
    await page.route("**/api/voice/synthesize/**", async route => {
      syntheses.push(route.request().postDataJSON().text);
      await route.fulfill({ path: join(root, "frontend/public", clip.url.slice(1)), contentType: "audio/mpeg" });
    });
    let transcript = "А далеко ехать?";
    await page.route("**/api/voice/transcribe/**", route => route.fulfill({
      json: { transcript, model: "fixture", stt_latency_ms: 0 },
    }));
    const readLog = async () => {
      const source = ts.transpileModule(readFileSync(join(root, "frontend/app/demo-log.ts"), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText;
      return page.evaluate(async code => {
        const log = await import(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
        const current = log.readDemoLog();
        return { rows: log.logRows(current), csv: log.logCsv(current) };
      }, source);
    };
    const recommendation = async id => assert.ok(await poll(async () =>
      (await readLog()).rows.some(row => row.action === "recommend" && row.order_id === id)));
    const ready = () => page.locator('.assistant-entry [data-avatar-state="listening"]').waitFor();
    await page.goto(origin + "/replay/?final=" + prepared.session);
    await page.getByRole("button", { name: "Запустить смену" }).click();
    if (multiOrder) {
      await recommendation("102");
      await ready();
      transcript = "Назови первые два заказа";
      await page.evaluate(() => {
        const now = window.voiceQaContext.currentTime;
        window.voiceQaGain.setValueAtTime(.4, now);
        window.voiceQaGain.setValueAtTime(0, now + .65);
      });
      assert.ok(await poll(async () => (await readLog()).rows.some(row => row.action === "info" && row.order_ids?.length === 2)));
      const { csv } = await readLog();
      const rows = csv.trimEnd().split(/\r?\n/).filter(row => row.includes(",assistant,") && row.includes(",info,,заказ"));
      assert.equal(rows.length, 2);
      assert.deepEqual(new Set(rows.map(row => row.split(",")[2])), new Set(["101", "102"]));
      assert.equal(rows[0].split(",").slice(5).join(","), rows[1].split(",").slice(5).join(","));
      writeFileSync(join(stage53, "multi-order-mock.csv"), csv);
      return;
    }
    await recommendation("101");
    await ready();
    for (const [phrase, id] of [["А далеко ехать?", "101"], [wordBid ? "Предложи пятьсот рублей" : "Бери", "102"]]) {
      if (id === "102" && interruptAdvice) {
        await page.waitForResponse(response => response.url().endsWith("/api/demo/recommendation/") &&
          response.request().postDataJSON()?.candidate === "102" && response.ok());
        await page.locator('.assistant-entry [data-avatar-state="speaking"]').waitFor();
        const interrupted = page.waitForRequest(request => request.url().endsWith("/api/voice/answer/") &&
          request.postDataJSON()?.transcript === transcript);
        await page.evaluate(() => {
          const now = window.voiceQaContext.currentTime;
          window.voiceQaGain.setValueAtTime(.4, now);
          window.voiceQaGain.setValueAtTime(0, now + .65);
        });
        await interrupted;
        await ready();
        const artifact = await readLog();
        assert.deepEqual(artifact.rows.filter(row => row.action === "recommend").map(row => row.order_id), ["101"]);
        writeFileSync(join(output, "mock-final-interrupted-log.csv"), artifact.csv);
        return;
      }
      if (id === "102") await recommendation(id);
      await ready();
      transcript = phrase;
      const answered = page.waitForRequest(request => request.url().endsWith("/api/voice/answer/")
        && request.postDataJSON()?.transcript === phrase);
      await page.evaluate(() => {
        const now = window.voiceQaContext.currentTime;
        window.voiceQaGain.setValueAtTime(.4, now);
        window.voiceQaGain.setValueAtTime(0, now + .65);
      });
      const request = await answered;
      assert.equal(request.postDataJSON().demo.spoken_order, id);
    }
    const stateUrl = origin + "/api/demo/replay/" + prepared.session + "/";
    assert.ok(await poll(async () => {
      const state = (await (await page.request.get(stateUrl)).json()).state;
      return state.earnings.offer?.order === "102" || state.order === "102";
    }));
    await ready();
    const { csv, rows } = await readLog();
    assert.deepEqual(rows.filter(row => row.action === "recommend").map(row => row.order_id), ["101", "102"]);
    if (wordBid) {
      assert.match(csv, /,driver,102,command,500,Предложи пятьсот рублей,/u);
      writeFileSync(join(stage53, "word-bid-mock.csv"), csv);
      return;
    }
    assert.match(csv, /,driver,102,command,,Бери,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}/u);
    assert.match(csv, /,assistant,101,info,,Подача займёт около/u);
    if (fullWindow) {
      await page.goto(origin + "/logs/");
      const readState = async () => (await (await page.request.get(stateUrl)).json()).state;
      const state = await readState();
      const end = state.replay.started_at * 1000 + 600_000;
      await page.waitForTimeout(Math.max(0, end - state.snapshot_at_ms - 1500));
      const before = await readState();
      assert.equal(before.replay_ended, false);
      assert.equal(before.replay.started_at, state.replay.started_at);
      let after = before;
      const deadline = performance.now() + 5000;
      while (after.snapshot_at_ms < end && performance.now() < deadline) {
        await page.waitForTimeout(Math.max(20, end - after.snapshot_at_ms));
        after = await readState();
      }
      assert.ok(after.snapshot_at_ms >= end, "Server clock did not reach minute ten");
      assert.equal(after.replay_ended, true);
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Скачать LEDOROOB_log.csv" }).click();
      const file = await download;
      assert.equal(file.suggestedFilename(), "LEDOROOB_log.csv");
      await file.saveAs(join(__dirname, "mock-final-at-minute-ten.csv"));
      assert.match(readFileSync(join(__dirname, "mock-final-at-minute-ten.csv"), "utf8"), /,driver,102,command,,Бери,/u);
      writeFileSync(join(__dirname, "minute-ten.json"), JSON.stringify({
        before_end_ms: before.snapshot_at_ms - end, observed_end_ms: after.snapshot_at_ms - end,
        filename: file.suggestedFilename(), paidProviderRequests: 0,
      }, null, 2) + "\n");
    } else {
      writeFileSync(join(output, "mock-final-log.csv"), csv);
      writeFileSync(join(output, "mock-final-metrics.json"), JSON.stringify({
        recommendations: rows.filter(row => row.action === "recommend").map(({ order_id, ts, real_ts }) => ({ order_id, ts, real_ts })),
        syntheticEligibleOrders: 2, localSynthesisRequests: syntheses.length, paidProviderRequests: 0,
      }, null, 2) + "\n");
      await page.goto(origin + "/logs/");
      await page.getByRole("button", { name: "Скачать LEDOROOB_log.csv" }).waitFor();
      await page.context().setOffline(true);
      const offlineDownload = page.waitForEvent("download");
      await page.getByRole("button", { name: "Скачать LEDOROOB_log.csv" }).click();
      const offlineFile = await offlineDownload;
      assert.equal(offlineFile.suggestedFilename(), "LEDOROOB_log.csv");
      await offlineFile.saveAs(join(output, "mock-final-offline-log.csv"));
      assert.match(readFileSync(join(output, "mock-final-offline-log.csv"), "utf8"), /,driver,102,command,,Бери,/u);
    }
  } finally {
    await browser.close();
  }
});

async function poll(check) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await check()) return true;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return false;
}
