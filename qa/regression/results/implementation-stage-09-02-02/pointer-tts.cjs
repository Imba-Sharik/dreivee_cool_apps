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
        if (!holdSpeech && !window.holdControlledReply) setTimeout(() => { if (window.playback === this && this.src === source) this.onended(); }, 30);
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

test("pointer release, TTS overlap and rapid mic switching keep one upload", async t => {
  const page = await setup(t, { startOnMap: true, manualVoice: true });
  const uploads = [];
  await page.route("**/api/voice/transcribe/", route => {
    uploads.push(route.request().headers()["x-voice-recording"]);
    return route.fulfill({ json: { transcript: "Где спрос?", model: "fixture", stt_latency_ms: 10 } });
  });
  const mic = page.getByRole("button", { name: "Микрофон", exact: true });
  const send = page.getByRole("button", { name: "Отправить запись", exact: true });
  await page.locator(".assistant-entry").click();
  await send.waitFor();
  await page.evaluate(() => {
    window.holdControlledReply = true;
    window.submitEvents = [];
    const submit = document.querySelector(".manual-phrase");
    for (const type of ["pointerdown", "pointerup", "click"]) {
      submit.addEventListener(type, event => window.submitEvents.push([type,event.isTrusted]));
    }
  });
  const box = await send.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  assert.equal(uploads.length, 0);
  await page.mouse.up();
  await page.getByText("Отвечаю", { exact: true }).waitFor();
  await page.waitForFunction(() => window.playback?.src.startsWith("blob:"));
  await mic.dblclick();
  assert.equal(await page.evaluate(() => window.requests), 1);
  assert.deepEqual(await page.evaluate(() => window.submitEvents), [
    ["pointerdown",true],["pointerup",true],["click",true],
  ]);
  assert.equal(uploads.length, 1);
  await page.evaluate(() => window.playback.onended());
  await page.getByText("Микрофон выключен", { exact: true }).waitFor();
  await page.waitForFunction(() => window.tracks.every(track => track.readyState === "ended"));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.requests), 1);
  await mic.dblclick();
  await page.waitForTimeout(300);
  if (await send.isVisible()) await mic.click();
  await page.waitForFunction(() => window.tracks.every(track => track.readyState === "ended"));
  assert.equal(uploads.length, 1);
});
