// Start frontend-dev first. Run with npm run test:voice after npx playwright install chromium.
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { readFile } = require("node:fs/promises");
const { before, after, test } = require("node:test");
const { chromium } = require("playwright");

let browser;
before(async () => {
  browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    args: ["--autoplay-policy=no-user-gesture-required", "--disable-gpu"],
  });
});
after(async () => { await browser?.close(); });

async function setup(t, options = {}) {
  const page = await browser.newPage({ viewport: { width: options.width || 360, height: 800 } });
  if (options.expireManual) await page.addInitScript(() => {
    const timer = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => timer(callback, delay === 45000 ? 500 : delay, ...args);
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(6000);
  page.setDefaultNavigationTimeout(30000);
  await page.addInitScript(({ slowPermission, denied, holdSpeech, realPlayer }) => {
    window.tracks = [];
    window.requests = 0;
    window.playedSources = [];
    navigator.mediaDevices.getUserMedia = async constraints => {
      // These tests exercise the conversation microphone, with wake-word capture disabled.
      if (constraints.audio?.channelCount === 1) throw new DOMException("Wake disabled", "NotAllowedError");
      window.requests++;
      if (denied) throw new DOMException("Permission denied", "NotAllowedError");
      if (slowPermission) await new Promise(resolve => { window.grant = resolve; });
      const context = window.testAudio ??= new AudioContext();
      await context.resume();
      const destination = context.createMediaStreamDestination();
      const tone = context.createOscillator();
      const gain = context.createGain();
      gain.gain.value = 0;
      tone.connect(gain).connect(destination);
      tone.start();
      window.level = gain.gain;
      window.tracks.push(destination.stream.getAudioTracks()[0]);
      return destination.stream;
    };
    if (realPlayer) {
      const NativeAudio = window.Audio;
      window.Audio = function () {
        const player = window.streamPlayer = new NativeAudio();
        player.addEventListener("playing", () => window.playedSources.push(new URL(player.currentSrc).pathname));
        return player;
      };
      return;
    }
    // These session tests simulate playback on browsers without MP3 MediaSource support.
    window.MediaSource = undefined;
    window.Audio = class extends EventTarget {
      onended() { this.dispatchEvent(new Event("ended")); }
      async play() {
        if (this.src.startsWith("data:audio/wav")) {
          this.unlocked = navigator.userActivation.isActive;
          return;
        }
        if (!this.unlocked) throw new DOMException("Tap to enable playback", "NotAllowedError");
        if (!this.src.startsWith("blob:") && !this.src.startsWith("/voice/")) throw new Error("Expected server audio");
        const source = this.src;
        window.playback = this;
        if (!holdSpeech) setTimeout(() => { if (window.playback === this && this.src === source) this.onended(); }, 30);
      }
      pause() { if (window.playback === this) window.playback = null; }
    };
  }, options);
  const origin = process.env.VOICE_TEST_URL || "http://localhost:3000";
  const replayUrl = new URL("/replay/", origin);
  const homeUrl = new URL(origin);
  if (options.earlyMs) homeUrl.searchParams.set("early_ms", String(options.earlyMs));
  if (options.disableEarly) replayUrl.searchParams.set("early_stt", "0");
  await page.goto(options.finalReplay ? replayUrl.href : homeUrl.href, { waitUntil: "domcontentloaded" });
  if (options.finalReplay) {
    const folder = options.finalReplay === true ? "" : options.finalReplay;
    for (const name of ["feed_snapshots", "orders", "smart_notifications"]) {
      await page.locator(`input[name="${name}"]`).setInputFiles(join(__dirname, "../../qa/e2e/fixtures", folder, name + ".csv"));
    }
    await page.getByRole("button", { name: "Запустить смену", exact: true }).click();
    await page.getByRole("heading", { name: "Финальная смена" }).waitFor();
  } else if (options.waitForAvatar) await page.locator(".assistant-entry svg").first().waitFor({ timeout: 30000 });
  else await page.getByRole("article", { name: "Заказ · Анна" }).waitFor();
  await page.route("**/api/voice/readiness/", route =>
    route.fulfill({ json: { ready: !options.sttUnavailable, manual: Boolean(options.manualVoice) } }));
  await page.route("**/api/voice/answer/**", async route => {
    const { transcript } = route.request().postDataJSON();
    assert.ok(transcript);
    if (options.realCommands || ["Сообщить пассажиру, что я на месте", "Отмена", "Отправь"].includes(transcript)) {
      return route.continue();
    }
    await route.fulfill({ json: { status: "ok", answer: "Ответ сервера о спросе." } });
  });
  await page.route("**/api/voice/synthesize/**", route => {
    assert.ok(route.request().postDataJSON().text);
    return route.fulfill({ contentType: "audio/mpeg", body: Buffer.from("test audio") });
  });
  if (options.startOnMap) return page;
  await enterAssistant(page);
  if (options.startInChat) await page.locator(".voice-exit").click();
  else await page.getByRole("button", { name: "Вернуться к разговору" }).click();
  return page;
}

test("physical mock: idle and readiness do not answer; active text produces answer and TTS without STT", async t => {
  const page = await setup(t, { startOnMap: true });
  for (const path of ["readiness/", "answer/**", "synthesize/**"]) await page.unroute("**/api/voice/" + path);
  const hits = [];
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (!/^\/api\/voice\/(readiness|transcribe|answer|synthesize)\/$/.test(path)) return;
    const payload = path.endsWith("/answer/") ? req.postDataJSON() : undefined;
    hits.push({ path, transcript: payload?.transcript, request_id: payload?.demo?.request_id,
      recording_id: req.headers()["x-voice-recording"] });
  });
  const button = name => page.getByRole("button", { name, exact: true });
  await page.locator(".assistant-entry").click();
  await button("Отправить запись").click();
  await page.getByText("Микрофон выключен", { exact: true }).waitFor();
  await page.waitForFunction(() => window.tracks.length === 1 && window.tracks[0].readyState === "ended");
  const count = key => hits.filter(hit => hit.path.endsWith("/" + key + "/")).length;
  assert.deepEqual(["transcribe","answer","synthesize"].map(count), [1,1,1]);
  await Promise.all([page.waitForResponse("**/api/voice/readiness/"), button("Микрофон").click()]);
  await page.waitForTimeout(28000);
  assert.deepEqual(["transcribe","answer","synthesize"].map(count), [1,1,1]);
  assert.equal(await page.evaluate(() => window.requests), 1);
  await button("Открыть чат").click();
  const input = page.getByRole("textbox", { name: "Сообщение водителя" });
  await input.fill("Проверка текстового ввода");
  await Promise.all([page.waitForResponse("**/api/voice/synthesize/"), input.press("Enter")]);
  assert.deepEqual(["transcribe","answer","synthesize"].map(count), [1,2,2]);
  const answers = hits.filter(hit => hit.path.endsWith("/answer/"));
  const upload = hits.find(hit => hit.recording_id);
  assert.equal(answers[0].request_id, upload.recording_id);
  assert.equal(answers[1].transcript, "Проверка текстового ввода");
  assert.notEqual(answers[1].request_id, upload.recording_id);
  assert.equal(await page.evaluate(() => window.requests), 1);
  t.diagnostic(JSON.stringify(hits));
});