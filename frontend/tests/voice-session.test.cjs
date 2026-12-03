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
  const page = await browser.newPage({ viewport: { width: options.width || 360, height: 800 },
    ...(options.mobileAudio && { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" }) });
  if (options.expireManual) await page.addInitScript(() => {
    const timer = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => timer(callback, delay === 45000 ? 500 : delay, ...args);
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(6000);
  page.setDefaultNavigationTimeout(30000);
  await page.addInitScript(({ slowPermission, denied, holdSpeech, realPlayer, cabinBackground, mobileAudio, disableBargeIn }) => {
    if (disableBargeIn) localStorage.setItem("drive-barge-in", "0");
    if (mobileAudio) Object.defineProperty(navigator, "audioSession", { value: { type: "auto" } });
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
      if (cabinBackground) {
        for (const hz of [196, 247, 294]) {
          const note = context.createOscillator();
          const volume = context.createGain();
          volume.gain.value = 0.012;
          note.frequency.value = hz;
          note.connect(volume).connect(destination);
          note.start();
        }
        window.testMic = destination;
      }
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
        if (mobileAudio) window.routeAtPlayback = {
          type: navigator.audioSession.type, recording: window.tracks.some(track => track.readyState === "live"),
        };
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

async function startOnMap(page) {
  await page.getByRole("button", { name: "Начать голосовой разговор на карте", exact: true }).dblclick();
}

test("compact avatar holds its thinking hand until the reply starts", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true, holdSpeech: true });
  let receiveAnswer;
  const answerRequested = new Promise(resolve => { receiveAnswer = resolve; });
  await page.route("**/api/voice/answer/**", route => { receiveAnswer(route); });
  let finishTranscription;
  const transcriptionGate = new Promise(resolve => { finishTranscription = resolve; });
  await page.route("**/api/voice/transcribe/**", async route => {
    await transcriptionGate;
    await route.fulfill({ json: { transcript: "Где спрос?", model: "test", stt_latency_ms: 10 } });
  });
  const button = page.locator(".assistant-entry");
  const caption = page.locator(".map-compact-voice-status");
  await button.click();
  await speak(page);
  const hand = button.locator('[data-avatar-state="thinking"] .voice-orb-hand');
  await hand.waitFor();
  assert.ok((await hand.boundingBox()).width >= 12);
  assert.equal(await caption.innerText(), "Распознаю речь…");
  const originalHand = await hand.elementHandle();
  finishTranscription();
  await caption.getByText("Готовлю ответ", { exact: true }).waitFor();
  assert.ok(await hand.evaluate((current, original) => current === original, originalHand));
  assert.equal(await button.getAttribute("aria-expanded"), "false");
  const answer = await answerRequested;
  await answer.fulfill({ json: { status: "ok", answer: "Ответ сервера о спросе." } });
  await button.locator('[data-avatar-state="speaking"] [data-part="mouth"]').waitFor();
  assert.equal(await hand.count(), 0);
  assert.equal(await caption.innerText(), "Отвечаю");
});

test("voice advice waits until the driver ends the conversation and opts in", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true });
  let polls = 0;
  let claims = 0;
  await page.route("**/api/demo/recommendation/", route => {
    const data = route.request().postDataJSON();
    if (data.candidate) {
      claims++;
      return route.fulfill({ json: { claim: data.request_id } });
    }
    polls++;
    return route.fulfill({ json: { order: "market", bid: 500, answer: "Можно предложить 500 рублей. Предложить?" } });
  });
  const orb = page.locator(".assistant-entry");
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  const preference = page.getByRole("checkbox", { name: "Голосовые советы между разговорами" });
  assert.equal(await preference.isChecked(), false);
  await preference.check();
  await page.getByRole("dialog").getByRole("button", { name: "Закрыть" }).click();
  await orb.click();
  await orb.locator('[data-avatar-state="listening"]').waitFor();
  await page.waitForTimeout(3200); // Two poll intervals of silence inside the same conversation.
  assert.equal(polls, 0);
  await orb.click();
  await page.waitForFunction(() => window.tracks.length >= 2);
  await orb.locator('[data-avatar-state="listening"]').waitFor();
  assert.equal(polls, 1);
  assert.equal(claims, 1);
});

async function enterAssistant(page) {
  await startOnMap(page);
  await page.getByRole("button", { name: "Открыть чат", exact: true }).click();
}

async function homeSnapshot(page) {
  const session = await page.evaluate(() => sessionStorage.getItem("drive-demo-ride"));
  const response = await page.request.get(new URL(`/api/demo/replay/${session}/`, page.url()).href);
  assert.equal(response.status(), 200);
  return (await response.json()).state;
}

async function checkHomeFeed(page, unavailable) {
  const state = await homeSnapshot(page);
  assert.equal(state.stage, "offer");
  assert.ok(state.feed_ids.includes("market") || unavailable.includes("market"));
  for (const id of unavailable) assert.ok(!state.feed_ids.includes(id), id);
  assert.equal(new Set(state.feed_ids).size, state.feed_ids.length);
  await page.waitForFunction(expected => JSON.stringify(
    [...document.querySelectorAll(".order-feed [data-order-id]")].map(card => card.dataset.orderId)
  ) === JSON.stringify(expected), state.feed_ids);
  return state;
}

async function acceptOrder(page, passenger) {
  const card = page.getByRole("article", { name: `Заказ · ${passenger}`, exact: true });
  const row = card.locator(".demo-order-row-trigger");
  if (await row.count()) {
    await row.click();
    await page.getByRole("dialog").getByRole("button", { name: /^Принять за / }).click();
  } else {
    await card.getByRole("button", { name: "Принять", exact: true }).click();
  }
}

async function proposeFare(page, passenger, fare) {
  const card = page.getByRole("article", { name: `Заказ · ${passenger}`, exact: true });
  const row = card.locator(".demo-order-row-trigger");
  if (await row.count()) await row.click();
  else await card.getByRole("button", { name: "Предложить свою цену" }).click();
  await page.getByRole("dialog").getByRole("button", { name: `${fare} ₽`, exact: true }).click();
}

test("voice starts on the first SSE phrase and speaks the remainder once", async t => {
  const page = await setup(t, { holdSpeech: true });
  await page.evaluate(() => {
    const fetchImpl = window.fetch.bind(window);
    window.spoken = [];
    window.fetch = (url, options) => {
      if (String(url).includes("/voice/answer/")) {
        const encoder = new TextEncoder();
        const body = new ReadableStream({ start(controller) {
          const phrase = encoder.encode('event: speech\ndata: {"text":"Я рядом."}\n\n');
          controller.enqueue(phrase.slice(0, -4));
          controller.enqueue(phrase.slice(-4));
          window.completeAnswer = () => {
            controller.enqueue(encoder.encode('event: answer\ndata: {"status":"ok","answer":"Я рядом. Жду.","tts_text":"Я рядом. Жду."}\n\n'));
            controller.close();
          };
        } });
        return Promise.resolve(new Response(body, {headers: {"Content-Type": "text/event-stream"}}));
      }
      if (String(url).includes("/voice/synthesize/")) window.spoken.push(JSON.parse(options.body).text);
      return fetchImpl(url, options);
    };
  });
  const input = page.getByRole("textbox", { name: "Сообщение водителя" });
  await input.fill("Где машина?");
  await input.press("Enter");
  await page.waitForFunction(() => window.playback && window.spoken.length === 1);
  await page.evaluate(() => {
    window.firstPlayer = window.playback;
    window.firstSource = window.playback.src;
    window.completeAnswer();
  });
  await page.waitForFunction(() => window.spoken.length === 2);
  assert.ok(await page.evaluate(() => window.firstPlayer === window.playback));
  await page.evaluate(() => window.firstPlayer.onended());
  await page.waitForFunction(() => window.playback === window.firstPlayer && window.playback.src !== window.firstSource);
  assert.deepEqual(await page.evaluate(() => window.spoken), ["Я рядом.", "Жду."]);
});

test("prepared reply plays its local prefix and synthesizes only the continuation", async t => {
  const page = await setup(t, { holdSpeech: true });
  const { auto_offer_enabled: clip } = require("../public/voice/mode-replies.json");
  const continuation = "Лимит подачи пять минут.";
  await page.evaluate(({ text, continuation }) => {
    const original = window.fetch.bind(window);
    window.synthesized = [];
    window.fetch = (url, options) => {
      if (String(url).includes("/voice/answer/")) {
        return Promise.resolve(Response.json({ status: "ok", answer: text + " " + continuation }));
      }
      if (String(url).includes("/voice/synthesize/")) {
        window.synthesized.push(JSON.parse(options.body).text);
      }
      return original(url, options);
    };
  }, { text: clip.text, continuation });

  const question = page.getByRole("textbox", { name: "Сообщение водителя" });
  await question.fill("Какие настройки включены?");
  await question.press("Enter");
  await page.waitForFunction(url => window.playback?.src === url, clip.url);
  await page.evaluate(() => window.playback.onended());
  await page.waitForFunction(() => window.playback?.src.startsWith("blob:"));
  assert.deepEqual(await page.evaluate(() => window.synthesized), [continuation]);
});

test("interrupting a streaming answer keeps the next command and suppresses the late reply", async t => {
  const page = await setup(t, { holdSpeech: true });
  let uploaded;
  const capture = new Promise(resolve => { uploaded = resolve; });
  await page.route("**/api/voice/transcribe/**", route => {
    uploaded();
    return route.fulfill({ json: { transcript: "Начинаем поездку", model: "test", stt_latency_ms: 1 } });
  });
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.commands = [];
    window.spoken = [];
    window.fetch = (url, options) => {
      if (String(url).includes("/voice/synthesize/")) window.spoken.push(JSON.parse(options.body).text);
      if (!String(url).includes("/voice/answer/")) return original(url, options);
      window.commands.push(JSON.parse(options.body).transcript);
      if (window.commands.length > 1) return Promise.resolve(Response.json({ status: "ok", answer: "Начали поездку." }));
      const encoder = new TextEncoder();
      return Promise.resolve(new Response(new ReadableStream({ start(controller) {
        controller.enqueue(encoder.encode('event: speech\ndata: {"text":"Вы на месте."}\n\n'));
        window.completeAnswer = () => {
          controller.enqueue(encoder.encode('event: answer\ndata: {"status":"ok","answer":"Поздний ответ.","end_conversation":true}\n\n'));
          controller.close();
        };
      } }), { headers: { "Content-Type": "text/event-stream" } }));
    };
  });
  const input = page.getByRole("textbox", { name: "Сообщение водителя" });
  await input.fill("Я на месте");
  await input.press("Enter");
  await page.waitForFunction(() => window.playback && window.level);
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.level.value = 0.4; });
  await page.waitForFunction(() => !window.playback, undefined, { timeout: 1200 });
  await page.evaluate(() => { window.level.value = 0; });
  await Promise.race([capture, page.waitForTimeout(6000).then(() => { throw new Error("Missing interruption recording"); })]);
  await page.evaluate(() => window.completeAnswer());
  await page.waitForFunction(() => window.spoken.length === 2);
  assert.deepEqual(await page.evaluate(() => window.commands), ["Я на месте", "Начинаем поездку"]);
  assert.deepEqual(await page.evaluate(() => window.spoken), ["Вы на месте.", "Начали поездку."]);
});

test("MP3 plays before the stream ends and closing voice cancels the download", async t => {
  const page = await setup(t, { realPlayer: true });
  await page.evaluate(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (url, options) => {
      if (!String(url).includes("/api/voice/synthesize/")) return nativeFetch(url, options);
      const body = new ReadableStream({
        start(controller) {
          // Valid silent MPEG-1 Layer III frames. Keep the HTTP body open until cancellation.
          const frame = new Uint8Array(417);
          frame.set([0xff, 0xfb, 0x90, 0x00]);
          for (let i = 0; i < 120; i++) controller.enqueue(frame);
          options.signal.addEventListener("abort", () => {
            window.streamCancelled = true;
            controller.error(new DOMException("Aborted", "AbortError"));
          });
        },
      });
      return Promise.resolve(new Response(body, { headers: { "Content-Type": "audio/mpeg" } }));
    };
  });
  await page.getByRole("textbox", { name: "Сообщение водителя" }).fill("Проверка потока");
  await page.getByRole("textbox", { name: "Сообщение водителя" }).press("Enter");
  await page.waitForFunction(() => window.streamPlayer?.currentTime > 0.05, null, { timeout: 6000 });
  await page.getByRole("button", { name: "Завершить голосовой режим" }).click();
  await page.waitForFunction(() => window.streamCancelled && window.streamPlayer.paused);
});

test("after reload the map avatar appears only when the banner avatar lands", async t => {
  const page = await setup(t, { startOnMap: true, width: 1100 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    window.introFrames = { banner: 0, flight: 0, overlap: false };
    function observe() {
      const orb = document.querySelector(".assistant-entry .voice-orb");
      const phase = document.querySelector(".banner-avatar") ? "banner" :
        document.querySelector(".avatar-flight") ? "flight" : null;
      if (phase && orb) {
        window.introFrames[phase]++;
        if (getComputedStyle(orb).opacity !== "0") window.introFrames.overlap = true;
      }
      if (!phase && window.introFrames.flight) return;
      requestAnimationFrame(observe);
    }
    requestAnimationFrame(observe);
  });
  await page.reload();
  await page.waitForFunction(() => window.introFrames.flight > 0 && !document.querySelector(".avatar-flight"));
  const frames = await page.evaluate(() => window.introFrames);
  assert.ok(frames.banner > 0);
  assert.equal(frames.overlap, false);
  assert.equal(await page.locator(".assistant-entry .voice-orb").evaluate(e => getComputedStyle(e).opacity), "1");
});

test("mobile opens directly on the map without requesting a microphone", async t => {
  const page = await setup(t, { startOnMap: true });
  await page.getByRole("button", { name: "Начать голосовой разговор на карте" }).waitFor();
  const phone = await page.locator(".driver-phone").boundingBox();
  const header = await page.locator(".demo-driver-header").boundingBox();
  assert.equal(await page.locator(".demo-footer").isVisible(), false);
  assert.ok(Math.abs(phone.y - (header.y + header.height)) < 1);
  assert.equal(phone.x, 0);
  assert.equal(phone.width, 360);
  assert.ok(phone.y + phone.height <= 800);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), 800);
  await page.getByRole("button", { name: "Открыть карту спроса" }).click();
  await page.getByRole("button", { name: "Вернуться в ленту" }).click();
  assert.equal(await page.evaluate(() => window.requests), 0);
  await page.reload();
  await page.locator(".assistant-entry svg").waitFor();
  assert.equal(await page.evaluate(() => window.requests), 0);
});

test("single taps play the greeting and farewell; a double tap only expands the conversation", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true, realPlayer: true });
  const greetings = require("../public/voice/greetings.json");
  const farewell = "/voice/11ad355397f76dc2de0949f5.mp3";
  const toggle = page.locator(".assistant-entry");
  await toggle.click();
  await page.waitForFunction(clip => window.playedSources.includes(clip), greetings[0].url);
  await toggle.locator('[data-avatar-state="listening"]').waitFor();
  await toggle.click();
  await page.waitForFunction(clip => window.playedSources.includes(clip) &&
    window.tracks.every(track => track.readyState === "ended"), farewell);
  await toggle.dblclick();
  await page.waitForFunction(clip => window.playedSources.includes(clip), greetings[1].url);
  await page.locator('.map-controls[data-expanded="true"]').waitFor();
  assert.deepEqual(await page.evaluate(() => window.playedSources.filter(src => src.startsWith("/voice/"))),
    [greetings[0].url, farewell, greetings[1].url]);
});

test("unavailable STT keeps the microphone closed and orders usable", async t => {
  const page = await setup(t, { startOnMap: true, sttUnavailable: true });
  let uploads = 0;
  await page.route("**/api/voice/transcribe/", route => { uploads++; return route.abort(); });
  await page.locator(".assistant-entry").click();
  await page.getByText("Распознавание речи недоступно. Управляйте поездкой вручную.").waitFor();
  assert.equal(await page.evaluate(() => window.requests), 0);
  assert.equal(uploads, 0);
  await page.getByRole("article", { name: "Заказ · Анна" }).locator(".demo-order-row-trigger").click();
  await page.getByRole("dialog").waitFor();
});

test("TTS failure leaves the reply visible and does not create a spoken log row", async t => {
  const page = await setup(t, { startOnMap: true });
  await page.route("**/api/voice/transcribe/", route =>
    route.fulfill({ json: { transcript: "Где спрос?", model: "test", stt_latency_ms: 10 } }));
  await page.route("**/api/voice/synthesize/", route =>
    route.fulfill({ status: 503, json: { detail: "Unavailable" } }));
  await startOnMap(page);
  await speak(page);
  await page.getByText("Сервис озвучки недоступен. Ответ есть в чате.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Открыть чат", exact: true }).click();
  await page.getByRole("log").getByText("Ответ сервера о спросе.", { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem("drive-demo-log"))
    .entries.some(entry => entry.driver?.text === "Где спрос?" && entry.assistant)), false);
});

test("final Replay preserves preferences and supports notifications, confirmed auto-reply and shift controls", async t => {
  const page = await setup(t, { finalReplay: true, startOnMap: true, realCommands: true });
  const notice = page.getByRole("dialog", { name: "Новый заказ" });
  await notice.waitFor({ timeout: 16000 }); // Fixture schedules this notification ten seconds into the shift.
  await notice.getByRole("button", { name: "Пропустить", exact: true }).click();
  await notice.waitFor({ state: "hidden" });
  await page.unroute("**/api/voice/readiness/");
  await page.locator(".assistant-entry").click();
  await page.getByText("Распознавание речи недоступно. Управляйте поездкой вручную.").waitFor();
  await page.locator(".demo-order-row-trigger").first().click();
  await page.getByRole("dialog", { name: "Заказ", exact: true })
    .getByRole("button", { name: "Закрыть", exact: true }).click();
  await page.route("**/api/voice/readiness/", route => route.fulfill({ json: { ready: true, manual: false } }));
  await enterAssistant(page);
  await page.getByRole("button", { name: "Завершить голосовой режим" }).click();
  async function send(phrase, answer, surface = page.getByRole("log")) {
    const input = page.getByRole("textbox", { name: "Сообщение водителя" });
    await input.fill(phrase);
    const [response] = await Promise.all([page.waitForResponse("**/api/voice/answer/"), input.press("Enter")]);
    const result = await response.json();
    assert.match(result.answer, answer);
    await surface.getByText(result.answer, { exact: false }).last().waitFor();
    return result;
  }
  const city = await send("В область не беру", /высадкой в городе/);
  assert.equal(city.state.earnings.city_only, true);
  const proposal = await send("Включи автоотклик", /Подходит/);
  assert.equal(proposal.state.earnings.enabled, false);
  const confirmed = await send("От 100000 рублей", /Автоотклик включён/);
  assert.equal(confirmed.state.earnings.enabled, true);
  assert.equal(confirmed.state.earnings.min_fare, 100000);
  const paused = await send("Пауза в смене", /пауз/i);
  assert.equal(paused.state.work_state, "paused");
  await page.getByRole("button", { name: "К карте заказов" }).click();
  await page.reload();
  await page.getByRole("heading", { name: "Финальная смена" }).waitFor();
  const [resumed] = await Promise.all([page.waitForResponse("**/api/demo/command/"),
    page.getByRole("switch", { name: "Уведомления о новых заказах", checked: false }).click()]);
  const restored = await resumed.json();
  assert.ok(!restored.state.work_state);
  assert.equal(restored.state.earnings.city_only, true);
  assert.equal(restored.state.earnings.min_fare, 100000);
  await enterAssistant(page);
  await page.getByRole("button", { name: "Завершить голосовой режим" }).click();
  await send("Когда и где выгоднее работать в пятницу в 18?", /мало истории/i,
    page.getByRole("region", { name: "Карта спроса и заработка" }));
  await enterAssistant(page);
  await page.getByRole("button", { name: "Завершить голосовой режим" }).click();
  const ended = await send("Закончить смену", /смен|поезд/i);
  assert.equal(ended.state.work_state, "ended");
  await page.getByRole("button", { name: "К карте заказов" }).click();
});

test("final Replay imports once, restores after reload and keeps manual bidding available", async t => {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  t.after(() => page.close());
  const origin = process.env.VOICE_TEST_URL || "http://localhost:3000";
  page.setDefaultTimeout(8000);
  const requests = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) requests.push([request.method(), url.pathname]);
  });
  await page.goto(new URL("/replay/", origin).href);
  for (const name of ["feed_snapshots", "orders", "smart_notifications"]) {
    await page.locator(`input[name="${name}"]`).setInputFiles(
      join(__dirname, "../../qa/e2e/fixtures/stage-05-01", name + ".csv"));
  }
  const start = page.getByRole("button", { name: "Запустить смену", exact: true })
    .and(page.locator("button:enabled"));
  await start.waitFor();
  const files = await start.evaluate(button => [...button.form.querySelectorAll("input[type=file]")]
    .map(input => [input.name, input.files.length, input.validity.valid]));
  assert.deepEqual(files, [["feed_snapshots", 1, true], ["smart_notifications", 1, true], ["orders", 1, true]]);
  const [created] = await Promise.all([page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/demo/replay/final/" && response.request().method() === "POST"),
    start.evaluate(button => { button.form.requestSubmit(button); button.form.requestSubmit(button); })]);
  assert.equal(created.status(), 201);
  const session = (await created.json()).session;
  await page.getByRole("heading", { name: "Финальная смена" }).waitFor();
  await Promise.all([page.waitForResponse(response => response.url().endsWith(`/api/demo/replay/${session}/`) &&
    response.status() === 200), page.reload()]);
  const order = page.locator(".demo-order-row-trigger").first();
  await order.click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Принять за 500 ₽" }).click();
  for (const name of ["Я на месте", "Начать поездку", "Завершить поездку"]) {
    await page.getByRole("button", { name, exact: true }).click();
  }
  await page.getByRole("dialog", { name: "Вы выполнили заказ?" }).getByRole("button", { name: "Да", exact: true }).click();
  await page.getByRole("dialog", { name: "Оцените заказ" }).waitFor();
  const snapshot = await page.request.get(new URL(`/api/demo/replay/${session}/`, origin).href);
  const { state } = await snapshot.json();
  assert.equal(state.stage, "completed");
  assert.equal(state.completed_fares["401"], 500);
  assert.equal(requests.filter(([method, path]) => method === "POST" && path.endsWith("/replay/final/")).length, 1);
});

test("manual STT sends only on click and records a failed attempt without dispatching a command", async t => {
  const page = await setup(t, { startOnMap: true, manualVoice: true });
  let uploads = 0;
  let answers = 0;
  let uploadHeaders;
  let releaseStt;
  const sttGate = new Promise(resolve => { releaseStt = resolve; });
  t.after(releaseStt);
  await page.route("**/api/voice/transcribe/", async route => {
    uploads++;
    uploadHeaders = route.request().headers();
    await sttGate;
    return route.fulfill({ status: 503, json: { detail: "Unavailable" } });
  });
  await page.route("**/api/voice/answer/", route => { answers++; return route.abort(); });
  await page.locator(".assistant-entry").click();
  const send = page.getByRole("button", { name: "Отправить запись" });
  await send.waitFor();
  await page.evaluate(() => {
    window.expiredSend = document.querySelector(".manual-phrase");
  });
  await page.evaluate(() => { window.level.value = 0.42; });
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.level.value = 0; });
  await page.waitForTimeout(1100);
  assert.equal(uploads, 0);
  await send.evaluate(button => { button.click(); button.click(); button.click(); });
  assert.equal(uploads, 0);
  const timing = page.waitForRequest("**/api/voice/timing/");
  await Promise.all([page.waitForRequest("**/api/voice/transcribe/"), send.click({ clickCount: 3 })]);
  await page.getByText("Распознаю речь…", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Микрофон", exact: true }).dblclick();
  assert.equal(await page.evaluate(() => window.requests), 1);
  releaseStt();
  const event = await timing;
  const diagnostic = event.postDataJSON();
  assert.equal(diagnostic.end_source, "manual");
  assert.equal(diagnostic.outcome, "stt_error");
  assert.equal(diagnostic.stt_http_status, 503);
  assert.equal(diagnostic.stt_ms, undefined);
  assert.equal(diagnostic.upload_kind, "final");
  assert.ok(diagnostic.audio_bytes > 0 && diagnostic.audio_prepare_ms >= 0);
  assert.ok(diagnostic.speech_to_stop_ms >= 0);
  assert.match(diagnostic.request_id, /^[0-9a-f-]{36}$/);
  assert.equal(uploadHeaders["x-voice-recording"], diagnostic.request_id);
  assert.equal(uploadHeaders["x-voice-source"], "manual");
  assert.equal(answers, 0);
  assert.equal(uploads, 1);
  await page.waitForFunction(() => window.tracks[0].readyState === "ended");
  await page.evaluate(() => window.expiredSend.click());
  assert.equal(uploads, 1);
  const expiring = await setup(t, { startOnMap: true, manualVoice: true, expireManual: true });
  let expiredUploads = 0;
  await expiring.route("**/api/voice/transcribe/", route => { expiredUploads++; return route.abort(); });
  await expiring.locator(".assistant-entry").click();
  await expiring.getByText("Время записи истекло. Включите микрофон для новой попытки.", { exact: true }).waitFor();
  await expiring.waitForFunction(() => window.tracks.length === 1 && window.tracks[0].readyState === "ended");
  assert.equal(expiredUploads, 0);
});

test("five controlled voice turns use distinct one-shot recordings on the final Replay", async t => {
  const page = await setup(t, { finalReplay: "stage-05-01", startOnMap: true, realCommands: true,
    manualVoice: true, disableEarly: true });
  const session = await page.evaluate(() => sessionStorage.getItem("drive-case-session-undefined"));
  const snapshot = async () => (await (await page.request.get(
    new URL(`/api/demo/replay/${session}/`, page.url()).href)).json()).state;
  const phrases = ["Найди выгодный заказ", "Возьми первый", "Ставь 500", "Я на месте", "Подведи итоги смены"];
  const uploads = [];
  await page.route("**/api/voice/transcribe/", route => {
    const headers = route.request().headers();
    assert.equal(headers["x-voice-source"], "manual");
    const transcript = phrases[uploads.length];
    assert.ok(transcript);
    uploads.push(headers["x-voice-recording"]);
    return route.fulfill({ json: { transcript, model: "fixture", stt_latency_ms: 10 } });
  });
  const mic = page.getByRole("checkbox", { name: "Микрофон", exact: true })
    .or(page.getByRole("button", { name: "Микрофон", exact: true }));
  const send = page.getByRole("button", { name: "Отправить запись", exact: true });
  const button = name => page.getByRole("button", { name, exact: true });
  async function turn(index) {
    if (index) {
      if (await mic.isVisible()) await mic.click();
      else await page.locator(".assistant-entry").click();
    }
    await send.waitFor();
    await send.evaluate(button => { button.click(); button.click(); button.click(); });
    const gestures = [
      () => send.dblclick(),
      () => send.press("Enter"),
      () => send.press("Space"),
      () => send.click(),
      () => send.click(),
    ];
    const [event] = await Promise.all([page.waitForRequest("**/api/voice/timing/"), gestures[index]()]);
    assert.equal(event.postDataJSON().request_id, uploads[index]);
    await send.waitFor({ state: "hidden" });
    await page.getByText("Микрофон выключен", { exact: true }).waitFor();
    await page.waitForFunction(() => window.tracks.every(track => track.readyState === "ended"));
    assert.equal(uploads.length, index + 1);
  }
  await page.locator(".assistant-entry").click();
  await turn(0);
  assert.equal((await snapshot()).earnings.offer, null);
  await turn(1);
  await button("Я на месте").waitFor();
  assert.equal((await snapshot()).order, "401");
  for (const action of ["Я на месте", "Начать поездку", "Завершить поездку"]) await button(action).click();
  await page.getByRole("dialog", { name: "Вы выполнили заказ?" }).getByRole("button", { name: "Да", exact: true }).click();
  await button("Пропустить").click();
  assert.deepEqual((await snapshot()).visible, ["405"]);
  await turn(2);
  await button("Я на месте").waitFor();
  assert.equal((await snapshot()).order, "405");
  await turn(3);
  assert.equal((await snapshot()).stage, "waiting");
  for (const action of ["Начать поездку", "Завершить поездку"]) await button(action).click();
  await page.getByRole("dialog", { name: "Вы выполнили заказ?" }).getByRole("button", { name: "Да", exact: true }).click();
  await button("Пропустить").click();
  await turn(4);
  assert.deepEqual((await snapshot()).completed_fares, { 401: 500, 405: 500 });
  assert.equal(new Set(uploads).size, 5);
  const correlated = await page.evaluate(() => {
    const key = sessionStorage.getItem("drive-active-log");
    return JSON.parse(sessionStorage.getItem(key)).entries.filter(entry => entry.driver).map(entry => entry.id);
  });
  assert.deepEqual(correlated, uploads);
  await page.goto(new URL("/logs/", page.url()).href);
  async function exportFile(name, filename) {
    const [download] = await Promise.all([page.waitForEvent("download"),
      page.getByRole("button", { name, exact: true }).click()]);
    assert.equal(download.suggestedFilename(), filename);
    if (process.env.VOICE_JOURNAL_DIR) {
      await download.saveAs(join(process.env.VOICE_JOURNAL_DIR, "five-controlled-" + filename));
    }
    return readFile(await download.path(), "utf8");
  }
  const csv = await exportFile("Скачать log.csv", "log.csv");
  assert.equal(csv.split(/\r?\n/)[0], "ts,speaker,order_id,action,bid,text,real_ts");
  for (const phrase of phrases) assert.ok(csv.includes(phrase), phrase);
  const evidence = JSON.parse(await exportFile("Скачать диагностику", "voice-diagnostics.json"));
  assert.equal(evidence.session_id, session);
  assert.deepEqual(evidence.rows.filter(row => row.speaker === "driver").map(row => row.turn_id), uploads);
});
test("360px launcher starts voice in one tap, releases the mic on close and preserves the selected order", async t => {
  const page = await setup(t, { startOnMap: true });
  const toggle = page.locator(".assistant-entry");
  const close = page.getByRole("button", { name: "Завершить голосовой разговор" });
  assert.equal(await page.evaluate(() => window.requests), 0);
  await toggle.click();
  await toggle.locator('[data-avatar-state="listening"]').waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator("#map-assistant-actions").isVisible(), false);
  assert.equal(await page.evaluate(() => window.requests), 1);
  await toggle.dblclick();
  await page.locator('.map-controls[data-expanded="true"]').getByText("Слушаю вас", { exact: true }).waitFor();
  const feed = await page.locator(".order-feed").boundingBox();
  const panel = await page.locator(".map-controls").boundingBox();
  assert.ok(panel.y >= feed.y + feed.height && panel.x >= 0 && panel.x + panel.width <= 360);
  await close.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await page.waitForFunction(() => window.tracks[0].readyState === "ended");
  assert.equal(await page.evaluate(() => window.requests), 1);
  await acceptOrder(page, "Иван");
  await page.getByRole("button", { name: "Развернуть детали" }).click();
  await enterAssistant(page);
  await page.getByRole("button", { name: "К карте заказов" }).click();
  await page.getByRole("button", { name: "Свернуть детали" }).waitFor();
  await page.getByText("У главного входа в театр", { exact: true }).waitFor();
  await page.waitForFunction(() => window.tracks.every(track => track.readyState === "ended"));
  await startOnMap(page);
  await page.getByText("Слушаю вас", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.requests), 3);
});

const micState = page => page.locator(".mic-toggle").getAttribute("aria-pressed");

test("the map panel can be closed immediately after opening", async t => {
  const page = await setup(t, { startOnMap: true, slowPermission: true });
  await startOnMap(page);
  await page.waitForFunction(() => Boolean(window.grant));
  await page.getByRole("button", { name: "Завершить голосовой разговор" }).click();
  await page.getByRole("button", { name: "Начать голосовой разговор на карте" }).waitFor();
  await page.evaluate(() => window.grant());
  await page.waitForFunction(() => window.tracks[0]?.readyState === "ended");
});

test("close button receives the click while a map transcription is pending", async t => {
  const page = await setup(t, { startOnMap: true });
  let pendingRequest;
  await page.route("**/api/voice/transcribe/**", route => { pendingRequest = route; });
  await startOnMap(page);
  await speak(page);
  await page.getByText("Распознаю речь…", { exact: true }).waitFor();
  await page.locator('[data-avatar-state="thinking"] .voice-orb-hand').waitFor();
  const close = page.getByRole("button", { name: "Завершить голосовой разговор" });
  await close.scrollIntoViewIfNeeded();
  const receiver = await close.evaluate(button => {
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return button.contains(hit) ? "close" : hit?.className;
  });
  assert.equal(receiver, "close");
  const [failedUpload] = await Promise.all([
    page.waitForEvent("requestfailed", request => request.url() === pendingRequest.request().url()), close.click(),
  ]);
  assert.match(failedUpload.failure().errorText, /abort/i);
  await page.waitForFunction(() => window.tracks[0]?.readyState === "ended");
  await page.getByRole("button", { name: "Начать голосовой разговор на карте" }).waitFor();
  await pendingRequest.abort().catch(() => {});
  await enterAssistant(page);
  assert.equal(await page.getByRole("log").getByText("Поздняя расшифровка", { exact: false }).count(), 0);
});

test("map voice reacts to microphone input, transcribes and speaks without hiding orders", async t => {
  const page = await setup(t, { startOnMap: true, holdSpeech: true });
  let receiveAnswer;
  const answerRequested = new Promise(resolve => { receiveAnswer = resolve; });
  await page.route("**/api/voice/answer/**", route => { receiveAnswer(route); });
  await page.route("**/api/voice/transcribe/**", route => route.fulfill({
    json: { transcript: "Где спрос?", model: "test", stt_latency_ms: 10 },
  }));
  await startOnMap(page);
  const map = page.getByRole("region", { name: "Карта заказов" });
  await map.getByText("Слушаю вас", { exact: true }).waitFor();
  const orbWidth = await map.locator(".voice-orb").evaluate(el => el.offsetWidth);
  assert.ok(orbWidth > 0);
  await map.locator('[data-avatar-state="listening"] svg path').first().waitFor({ state: "attached" });
  assert.ok(await map.locator(".voice-orb > svg:first-child").evaluate(svg => svg.getBBox().width > svg.viewBox.baseVal.width / 2));
  await page.evaluate(() => { window.level.value = 0.42; });
  await page.waitForFunction(() => {
    const waves = document.querySelector('.map-controls [data-avatar-state="listening"] .voice-orb-waves');
    return waves && Number(getComputedStyle(waves).opacity) > 0.5;
  });
  await map.getByRole("article", { name: "Заказ · Иван", exact: true }).waitFor();
  await page.evaluate(() => { window.level.value = 0; });
  await map.locator('[data-avatar-state="thinking"] .voice-orb-hand').waitFor();
  const pendingAnswer = await answerRequested;
  assert.equal(pendingAnswer.request().postDataJSON().transcript, "Где спрос?");
  await pendingAnswer.fulfill({ json: { status: "ok", answer: "Ответ сервера о спросе." } });
  await page.waitForFunction(() => window.playback);
  await map.getByText("Отвечаю", { exact: true }).waitFor();
  await map.locator('[data-avatar-state="speaking"] svg').waitFor();
  await map.getByRole("button", { name: "Завершить голосовой разговор" }).click();
  await page.waitForFunction(() => window.tracks[0].readyState === "ended");
  await map.getByRole("article", { name: "Заказ · Иван", exact: true }).waitFor();
  await map.getByRole("article", { name: "Заказ · Анна", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.requests), 1);
  await enterAssistant(page);
  await page.locator(".phone-history").getByText(/Ответ сервера о спросе/).waitFor();
});
async function speak(page) {
  await page.getByText("Слушаю вас", { exact: true }).waitFor();
  await page.evaluate(() => { window.level.value = 0.4; });
  await page.waitForTimeout(650);
  await page.evaluate(() => { window.level.value = 0; });
}

test("noisy cabin ignores an unaddressed bid, then sends the addressed bid once", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true, cabinBackground: true });
  const commands = [];
  let recognized = "Ставь 700";
  await page.route("**/api/voice/transcribe/**", route => route.fulfill({
    json: { transcript: recognized, model: "test", stt_latency_ms: 20 },
  }));
  await page.route("**/api/voice/answer/**", async route => {
    commands.push(route.request().postDataJSON().transcript);
    await route.fulfill({ json: { status: "ok", answer: "Предложение отправлено." } });
  });
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  await page.getByRole("checkbox", { name: /Шумный салон/ }).check();
  await page.getByRole("button", { name: "Закрыть", exact: true }).click();
  await page.locator(".assistant-entry").click();
  const hint = page.getByText("Начните с «Драйви»", { exact: true });
  await hint.waitFor();
  async function utterance() {
    await page.waitForTimeout(350);
    await page.evaluate(async () => {
      const context = window.testAudio;
      const clip = await fetch("/voice/af8558060c81b32be5416e9f.mp3");
      const voice = context.createBufferSource();
      voice.buffer = await context.decodeAudioData(await clip.arrayBuffer());
      voice.connect(window.testMic);
      await new Promise(resolve => { voice.onended = resolve; voice.start(); });
      voice.disconnect();
    });
  }
  const ignored = page.waitForRequest(req => req.url().includes("/voice/timing/") && req.postDataJSON().outcome === "cancelled");
  await utterance();
  await ignored;
  assert.deepEqual(commands, []);
  recognized = "Драйви, ставь 550";
  const answer = page.waitForResponse(res => res.url().includes("/voice/answer/"));
  await hint.waitFor();
  await utterance();
  await answer;
  assert.deepEqual(commands, ["ставь 550"]);
});

test("driver voice enrollment gates the full microphone turn and survives reload", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true });
  const settings = page.getByRole("button", { name: "Настройки", exact: true });
  const close = page.getByRole("button", { name: "Закрыть", exact: true });
  const commands = [];
  let probes = 0;
  let plainUploads = 0;
  await page.route("**/api/voice/transcribe/**", route => { plainUploads++; return route.abort(); });
  await page.route("**/api/voice/driver/**", route => {
    const payload = route.request().postDataBuffer();
    assert.ok(payload.includes(Buffer.from("RIFF")));
    if (!payload.includes(Buffer.from('name="profile"'))) {
      return route.fulfill({ json: { decision: "enrolled", profile: "test-profile" } });
    }
    assert.ok(payload.includes(Buffer.from("test-profile")));
    probes++;
    return route.fulfill({ json: probes === 1 ? { decision: "uncertain" } :
      { decision: "matched", transcript: probes === 2 ? "Погода сегодня хорошая. Бери." : "Ставь 550",
        speech_overlap: probes === 2, stt_latency_ms: 10 } });
  });
  await page.route("**/api/voice/answer/**", route => {
    const { demo, transcript, history } = route.request().postDataJSON();
    if (demo.speech_overlap) {
      assert.equal(transcript, "Погода сегодня хорошая. Бери.");
      return route.fulfill({ json: { status: "ok", answer: "Слышу несколько голосов. Повторите команду, пожалуйста." } });
    }
    assert.ok(history.every(turn => !turn.content.includes("Бери.")));
    commands.push(transcript);
    return route.fulfill({ json: { status: "ok", answer: "Предложение отправлено." } });
  });
  await settings.click();
  await page.getByRole("checkbox", { name: /Шумный салон/ }).check();
  await page.getByRole("button", { name: "Записать мой голос" }).click();
  const remove = page.getByRole("button", { name: "Удалить голосовой профиль" });
  await remove.waitFor({ timeout: 16000 });
  await page.reload();
  await settings.click();
  await remove.waitFor();
  await close.click();
  await page.locator(".assistant-entry").click();
  await page.getByText("Слушаю водителя", { exact: true }).waitFor();
  async function say() {
    await page.waitForTimeout(300);
    await page.evaluate(() => { window.level.value = 0.4; });
    await page.waitForTimeout(650);
    await page.evaluate(() => { window.level.value = 0; });
  }
  await say();
  await page.getByText("Голос не подтверждён", { exact: true }).waitFor();
  assert.deepEqual(commands, []);
  const mixed = page.waitForResponse(res => res.url().includes("/voice/answer/"));
  await say();
  await mixed;
  await page.getByText("Слушаю водителя", { exact: true }).waitFor();
  assert.deepEqual(commands, []);
  const answered = page.waitForResponse(res => res.url().includes("/voice/answer/"));
  await say();
  await answered;
  assert.deepEqual(commands, ["Ставь 550"]);
  assert.equal(plainUploads, 0);
  await settings.click();
  await remove.click();
  await page.getByRole("button", { name: "Записать мой голос" }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("drive-driver-voice-campplus-v1")), null);
});

test("lost transcription upload asks to repeat and the next utterance works", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true });
  await page.evaluate(() => window.history.replaceState(null, "", "?early_stt=0"));
  const commands = [];
  let connected = false;
  await page.route("**/api/voice/transcribe/**", route => connected
    ? route.fulfill({ json: { transcript: "Где выше спрос?", model: "test", stt_latency_ms: 20 } })
    : route.abort("internetdisconnected"));
  await page.route("**/api/voice/answer/**", async route => {
    commands.push(route.request().postDataJSON().transcript);
    await route.fulfill({ json: { status: "ok", answer: "В центре." } });
  });
  await page.locator(".assistant-entry").click();
  await speak(page);
  await page.getByText("Связь прервалась. Проверьте сеть и повторите команду.", { exact: true }).waitFor();
  assert.deepEqual(commands, []);
  connected = true;
  await page.waitForTimeout(250);
  const answer = page.waitForResponse(res => res.url().includes("/voice/answer/"));
  await page.evaluate(() => { window.level.value = 0.4; });
  await page.waitForTimeout(520);
  await page.evaluate(() => { window.level.value = 0; });
  await answer;
  assert.deepEqual(commands, ["Где выше спрос?"]);
});

for (const delivered of [false, true]) {
  for (const recovered of [false, true]) {
    test(`voice bid outage: delivered=${delivered}, online for retry=${recovered}`, async t => {
      const page = await setup(t);
      const requests = [];
      const replies = [];
      let online = false;
      await page.route("**/api/voice/transcribe/**", route => route.fulfill({
        json: { transcript: "Предложи Анне 500", model: "test", stt_latency_ms: 1 },
      }));
      await page.route("**/api/voice/answer/**", async route => {
        const body = route.request().postDataJSON();
        requests.push(body);
        const first = requests.length === 1;
        if (!first && recovered) online = true;
        if ((first && delivered) || online) {
          const response = await route.fetch({ headers: { ...route.request().headers(), accept: "application/json" } });
          assert.equal(response.status(), 200);
          replies.push(await response.json());
          if (online) return route.fulfill({ response });
        }
        return route.abort("internetdisconnected");
      });
      await speak(page);
      const expected = recovered ? "Отклик на 500 рублей отправлен. Ждём пассажира." :
        "Связь прервалась. Не удалось проверить статус команды.";
      await page.getByText(expected, { exact: true }).waitFor();
      assert.equal(requests.length, 2);
      assert.deepEqual(requests[0], requests[1]);
      for (const reply of replies) {
        assert.deepEqual(reply.state.earnings.offer, { order: "market", price: 500 });
        assert.equal(reply.state.revision, requests[0].demo.revision + 1);
      }
      await page.context().setOffline(true);
      online = true;
      await page.context().setOffline(false);
      await page.waitForTimeout(1000);
      assert.equal(requests.length, 2);
      const session = requests[0].demo.session;
      const response = await page.request.get(new URL(`/api/demo/replay/${session}/`, page.url()).href);
      assert.equal(response.status(), 200);
      const { state } = await response.json();
      if (!delivered && !recovered) assert.equal(state.earnings.offer, null);
      else assert.ok(state.earnings.offer?.price === 500 || (state.order === "market" && state.price === 500));
      t.diagnostic(`session ${session}, request ${requests[0].demo.request_id}, committed replies ${replies.length}`);
    });
  }
}

async function checkCorrectedBid(t, earlyMs) {
  const page = await setup(t, { startOnMap: true, earlyMs });
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    window.journalWrites = { count: 0, characters: 0, wall_ms: 0 };
    Storage.prototype.setItem = function (key, value) {
      if (this !== sessionStorage || !key.startsWith("drive-demo-log")) return setItem.call(this, key, value);
      const start = performance.now();
      const result = setItem.call(this, key, value);
      window.journalWrites.wall_ms += performance.now() - start;
      window.journalWrites.count++;
      window.journalWrites.characters += value.length;
      return result;
    };
  });
  const commands = [];
  const uploads = [];
  await page.route("**/api/voice/transcribe/**", async route => {
    uploads.push(route.request().postDataBuffer().length);
    const transcript = uploads.length === 1 ? "Предложи 500" : "Предложи 500, нет, 550";
    await route.fulfill({ json: { transcript, model: "test", stt_latency_ms: 1 } });
  });
  await page.route("**/api/voice/answer/**", async route => {
    commands.push(route.request().postDataJSON().transcript);
    await route.fulfill({ json: { status: "ok", answer: "Отклик на 550 рублей отправлен." } });
  });
  await startOnMap(page);
  await page.getByText("Слушаю вас", { exact: true }).waitFor();
  const timing = page.waitForResponse("**/api/voice/timing/");
  await page.evaluate(() => {
    window.earlyFlushes = 0;
    const flush = MediaRecorder.prototype.requestData;
    MediaRecorder.prototype.requestData = function () {
      window.earlyFlushes++;
      return flush.call(this);
    };
    const now = window.testAudio.currentTime;
    for (const [offset, level] of [[0, .4], [.65, 0], [1.25, .4], [1.85, 0]]) {
      window.level.setValueAtTime(level, now + offset);
    }
  });
  await page.waitForRequest("**/api/voice/answer/**");
  await page.getByText("Слушаю вас", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.earlyFlushes), 2);
  assert.equal(uploads.length, 2);
  assert.ok(uploads[1] > uploads[0]);
  assert.deepEqual(commands, ["Предложи 500, нет, 550"]);
  const timingResponse = await timing;
  assert.equal(timingResponse.status(), 204);
  const diagnostic = timingResponse.request().postDataJSON();
  assert.equal(diagnostic.upload_kind, "early");
  assert.ok(diagnostic.audio_bytes > 0 && diagnostic.audio_prepare_ms >= 0);
  assert.ok(diagnostic.speech_to_stop_ms >= 0);
  const storage = await page.evaluate(() => window.journalWrites);
  assert.ok(storage.count > 0);
  t.diagnostic(JSON.stringify({ early_ms: earlyMs, uploads_bytes: uploads, storage, ...diagnostic }));
}

for (const earlyMs of [140, 200, 300]) {
  test(`a corrected bid dispatches only the complete command at ${earlyMs} ms`, t => checkCorrectedBid(t, earlyMs));
}

test("an explicit farewell closes on the short silence window", async t => {
  const page = await setup(t, { startOnMap: true });
  await page.route("**/api/voice/transcribe/**", route => route.fulfill({
    json: { transcript: "Заверши разговор.", model: "test", stt_latency_ms: 1 },
  }));
  await startOnMap(page);
  await page.getByText("Слушаю вас", { exact: true }).waitFor();
  await page.evaluate(() => {
    const stop = MediaRecorder.prototype.stop;
    MediaRecorder.prototype.stop = function () {
      if (window.silenceBegan !== undefined) window.firstStop ??= performance.now();
      return stop.call(this);
    };
    window.level.value = .4;
  });
  await page.waitForTimeout(650);
  await page.evaluate(() => {
    window.level.value = 0;
    window.silenceBegan = performance.now();
  });
  await page.waitForFunction(() => window.firstStop !== undefined);
  const silence = await page.evaluate(() => window.firstStop - window.silenceBegan);
  assert.ok(silence >= 600 && silence < 950, `Recorder stopped after ${silence} ms`);
  await page.getByRole("button", { name: "Начать голосовой разговор на карте", exact: true }).waitFor();
});

test("chat selects a specific order, reload clears chat and restores the trip", async t => {
  const page = await setup(t, { startOnMap: true, realCommands: true });
  async function openChat() {
    assert.equal(await page.getByRole("button", { name: /Открыть.*чат/ }).count(), 0);
    await enterAssistant(page);
    await page.getByRole("button", { name: "Завершить голосовой режим" }).click();
  }
  async function send(text, expected) {
    const input = page.getByRole("textbox", { name: "Сообщение водителя" });
    await input.fill(text);
    await input.press("Enter");
    await page.getByRole("log").getByText(expected).last().waitFor();
  }
  await openChat();
  const before = await checkHomeFeed(page, []);
  assert.ok(before.feed_ids.includes("theatre"));
  await send("Прими заказ", /Какой заказ\? Назови имя пассажира/i);
  const pending = await homeSnapshot(page);
  assert.equal(pending.stage, "offer");
  assert.equal(pending.order, null);
  assert.equal(pending.earnings.offer, null);
  await send("Иван", /Отклик на 620 рублей отправлен/);
  await page.reload();
  await page.getByText("Двигайтесь к пассажиру", { exact: true }).waitFor();
  assert.equal((await homeSnapshot(page)).order, "theatre");
  await openChat();
  assert.equal(await page.locator(".phone-turn").count(), 0);
  await send("Я на месте", /Прибытие отмечено/);
  await send("Начни поездку", /Поездка началась/);
  await send("Заверши поездку", /Вы выполнили заказ/);
  await send("Да", /Поездка завершена/);
  await send("Четыре звезды", /Оценка сохранена: 4/);
  await page.getByRole("button", { name: "К карте заказов" }).click();
  await page.getByRole("article", { name: "Заказ · Анна" }).waitFor();
  assert.ok(await page.evaluate(() => window.tracks.every(track => track.readyState === "ended")));
});

test("one microphone session recommends, accepts, drives and skips the rating", async t => {
  const page = await setup(t, { startOnMap: true, realCommands: true, realPlayer: true });
  const phrases = ["Какой заказ лучше?", "Бери его", "Я на месте", "Начни поездку", "Заверши поездку", "Да", "Пропусти оценку"];
  // Exercise real playback for synthesized questions without calling an external speech service.
  await page.route("**/api/voice/synthesize/**", route => route.fulfill({
    contentType: "audio/mpeg", path: require("node:path").join(__dirname, "../public/voice/006c839cb1aefe74cc9acf29.mp3"),
  }));
  await page.route("**/api/voice/transcribe/**", route => route.fulfill({
    json: { transcript: phrases.shift(), model: "test", stt_latency_ms: 1 },
  }));
  await startOnMap(page);
  const stages = [
    [/500 рублей(?:\. Ставить\?)?/, page.getByRole("article", { name: "Заказ · Анна" })],
    [/Отклик на 500 рублей отправлен/, page.getByText("Двигайтесь к пассажиру", { exact: true })],
    [/Прибытие отмечено/, page.getByRole("img", { name: "Ждём пассажира" })],
    [/Поездка началась/, page.getByText("Двигайтесь к месту назначения", { exact: true })],
    [/Вы выполнили заказ/, page.getByRole("dialog", { name: "Вы выполнили заказ?" })],
    [/Поездка завершена/, page.getByRole("dialog", { name: "Оцените заказ" })],
    [/Оценка пропущена/, page.getByRole("article", { name: "Заказ · Иван" })],
  ];
  for (const [confirmation, screen] of stages) {
    const playedBefore = await page.evaluate(() => window.playedSources.length);
    const [result] = await Promise.all([page.waitForResponse("**/api/voice/answer/**"), speak(page)]);
    assert.match(result.headers()["content-type"], /text\/event-stream/);
    const phrase = result.request().postDataJSON().transcript;
    await page.waitForFunction(({ count, phrase, pattern }) => {
      const log = JSON.parse(sessionStorage.getItem("drive-demo-log"));
      const entry = log?.entries.find(entry => entry.driver?.text === phrase && new RegExp(pattern).test(entry.assistant?.text));
      if (entry?.timing?.audio_source === "tts") return window.playedSources.length > count;
      return entry?.timing?.audio_source === "clip" && window.playedSources.slice(count).some(src => /^\/voice\/[a-f0-9]{24}\.mp3$/.test(src));
    }, { count: playedBefore, phrase, pattern: confirmation.source }).catch(async error => {
      t.diagnostic(await page.evaluate(text => JSON.stringify(JSON.parse(sessionStorage.getItem("drive-demo-log"))
        ?.entries.find(entry => entry.driver?.text === text)), phrase));
      throw error;
    });
    await screen.waitFor();
    // Accepting a fare can play the offer and then the passenger's confirmation.
    await page.getByText("Слушаю вас", { exact: true }).waitFor({ timeout: 16000 }).catch(async error => {
      t.diagnostic(`${phrase}: ${await page.locator(".map-voice-status").allTextContents()}`);
      throw error;
    });
  }
  await page.getByRole("article", { name: "Заказ · Иван" }).waitFor();
  assert.equal(await page.evaluate(() => window.requests), 1);
  const session = await page.evaluate(() => sessionStorage.getItem("drive-demo-ride"));
  const completed = await homeSnapshot(page);
  assert.deepEqual(completed.completed_fares, { market: 500 });
  const logs = new URL("/logs/", page.url()).href;
  await page.goto(logs);
  async function download(name, filename) {
    const started = performance.now();
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name, exact: true }).click()]);
    assert.equal(file.suggestedFilename(), filename);
    if (process.env.VOICE_JOURNAL_DIR) await file.saveAs(join(process.env.VOICE_JOURNAL_DIR, filename));
    const bytes = await readFile(await file.path());
    t.diagnostic(`${filename}: ${bytes.length} bytes, ${Math.round(performance.now()-started)} ms`);
    return bytes.toString("utf8");
  }
  const csv = await download("Скачать log.csv", "log.csv");
  const rows = csv.trimEnd().split(/\r?\n/);
  assert.equal(rows[0], "ts,speaker,order_id,action,bid,text,real_ts");
  const recommendation = rows.find(row => row.includes(",assistant,market,recommend,500,"));
  assert.ok(recommendation);
  assert.ok(rows.some(row => row.includes(",driver,market,command,,Какой заказ лучше?")));
  assert.ok(rows.some(row => row.includes(",driver,market,command,500,Бери его")));
  const evidence = JSON.parse(await download("Скачать диагностику", "voice-diagnostics.json"));
  assert.equal(evidence.session_id, session);
  assert.equal(evidence.acoustic, "NOT_MEASURED");
  const driver = evidence.rows.filter(row => row.speaker === "driver");
  assert.equal(driver.length, stages.length);
  assert.equal(new Set(driver.map(row => row.turn_id)).size, stages.length);
  assert.ok(driver.every(row => evidence.turns.some(turn => turn.turn_id === row.turn_id)));
  const other = await browser.newPage();
  await other.goto(logs);
  assert.equal(await other.getByRole("button", { name: "Скачать log.csv", exact: true }).isDisabled(), true);
  await other.close();
});

test("final CSV Replay exports correlated recommendation, bid and failed STT evidence", async t => {
  const page = await setup(t, { finalReplay: "stage-05-01", startOnMap: true, realCommands: true, disableEarly: true });
  const origin = new URL(page.url()).origin;
  const session = await page.evaluate(() => sessionStorage.getItem("drive-case-session-undefined"));
  const uploadIds = [];
  const phrases = ["Найди выгодный заказ", "Ставь 500"];
  let markPending;
  const pendingCancellation = new Promise(resolve => { markPending = resolve; });
  await page.route("**/api/voice/transcribe/", route => {
    uploadIds.push(route.request().headers()["x-voice-recording"]);
    if (uploadIds.length === 1) return route.fulfill({ status: 503, json: { detail: "Fixture STT unavailable" } });
    if (uploadIds.length === 2) {
      markPending(route);
      return;
    }
    const transcript = phrases.shift();
    assert.ok(transcript);
    return route.fulfill({ json: { transcript, model: "fixture", stt_latency_ms: 10 } });
  });
  async function listenFor(pattern) {
    await speak(page);
    await page.waitForFunction(({ previousSession, pattern }) => {
      const activeKey = sessionStorage.getItem("drive-active-log");
      const journal = JSON.parse(sessionStorage.getItem(activeKey));
      return journal?.sessionId === previousSession &&
        journal.entries.some(entry => new RegExp(pattern).test(entry.assistant?.text ?? ""));
    }, { previousSession: session, pattern });
  }
  await startOnMap(page);
  await speak(page);
  await page.getByText("Речь не распознана. Микрофон выключен. Управляйте поездкой вручную.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Микрофон", exact: true }).click();
  await speak(page);
  await page.getByText("Распознаю речь…", { exact: true }).waitFor();
  const pendingRoute = await pendingCancellation;
  const [cancelledUpload] = await Promise.all([
    page.waitForEvent("requestfailed", request => request.headers()["x-voice-recording"] === uploadIds[1]),
    page.getByRole("button", { name: "Завершить голосовой разговор", exact: true }).click(),
  ]);
  assert.match(cancelledUpload.failure().errorText, /abort/i);
  await pendingRoute.abort().catch(() => {});
  await page.waitForFunction(id => {
    const journal = JSON.parse(sessionStorage.getItem(sessionStorage.getItem("drive-active-log")));
    return journal?.entries.some(entry => entry.id === id && entry.timing?.outcome === "cancelled");
  }, uploadIds[1]);
  await startOnMap(page);
  await listenFor("Заказ 401");
  await listenFor("Отклик на 500 рублей");
  await page.getByRole("button", { name: "Я на месте", exact: true }).waitFor();
  for (const name of ["Я на месте", "Начать поездку", "Завершить поездку"]) {
    await page.getByRole("button", { name, exact: true }).click();
  }
  await page.getByRole("dialog", { name: "Вы выполнили заказ?" }).getByRole("button", { name: "Да", exact: true }).click();
  await page.getByRole("dialog", { name: "Оцените заказ" }).waitFor();
  const snapshot = await page.request.get(`${origin}/api/demo/replay/${session}/`);
  assert.deepEqual((await snapshot.json()).state.completed_fares, { 401: 500 });
  await page.goto(`${origin}/logs/`);
  async function exportFile(name, filename) {
    const [download] = await Promise.all([
      page.waitForEvent("download"), page.getByRole("button", { name, exact: true }).click(),
    ]);
    assert.equal(download.suggestedFilename(), filename);
    if (process.env.VOICE_JOURNAL_DIR) {
      await download.saveAs(join(process.env.VOICE_JOURNAL_DIR, "final-replay-" + filename));
    }
    return readFile(await download.path(), "utf8");
  }
  const csv = await exportFile("Скачать log.csv", "log.csv");
  assert.match(csv, /,assistant,401,recommend,500,/);
  assert.match(csv, /,driver,401,command,500,Ставь 500,/);
  const evidence = JSON.parse(await exportFile("Скачать диагностику", "voice-diagnostics.json"));
  assert.equal(evidence.session_id, session);
  assert.equal(new Set(uploadIds).size, 4);
  assert.deepEqual(evidence.rows.filter(row => row.speaker === "driver").map(row => row.turn_id), uploadIds.slice(2));
  assert.ok(uploadIds.slice(2).every(id =>
    Number.isInteger(evidence.turns.find(turn => turn.turn_id === id)?.revision)));
  assert.equal(evidence.turns.find(turn => turn.turn_id === uploadIds[0])?.timing.outcome, "stt_error");
  assert.equal(evidence.turns.find(turn => turn.turn_id === uploadIds[1])?.timing.outcome, "cancelled");
});

test("ending voice allows text-only chat and reloading never restarts the mic", async t => {
  const page = await setup(t, { startInChat: true });
  let uploads = 0;
  await page.route("**/api/voice/transcribe/**", route => { uploads++; return route.abort(); });
  const start = page.getByRole("button", { name: "Начать голосовой разговор" });
  await start.waitFor();
  await page.locator(".phone-compose input").fill("Где выше спрос?");
  await page.locator(".phone-compose input").press("Enter");
  await page.locator(".phone-history").getByText(/Ответ сервера о спросе/).waitFor();
  assert.equal(await page.evaluate(() => window.requests), 1);
  assert.ok(await page.evaluate(() => window.tracks.every(track => track.readyState === "ended")));
  await start.click();
  await page.getByText("Слушаю вас", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.requests), 2);
  await page.reload();
  await page.getByRole("region", { name: "Карта заказов" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.requests), 0);
  assert.equal(await page.locator(".mic-toggle").count(), 0);
  assert.equal(uploads, 0);
});

test("mobile can interrupt a spoken reply, discard its echo and accept the next command once", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true, mobileAudio: true, holdSpeech: true });
  let transcript = "Где спрос?";
  const commands = [];
  await page.route("**/api/voice/transcribe/**", route =>
    route.fulfill({ json: { transcript, model: "test", stt_latency_ms: 1 } }));
  await page.route("**/api/voice/answer/**", route => {
    const data = route.request().postDataJSON();
    commands.push(data.transcript);
    return route.fulfill({ json: { status: "ok", answer: "Можно ехать в центр." } });
  });
  await page.locator(".assistant-entry").click();
  async function interrupt() {
    await page.waitForFunction(() => window.playback && window.level && navigator.audioSession.type === "play-and-record");
    await page.waitForTimeout(400);
    await page.evaluate(() => { window.level.value = 0.4; });
    await page.waitForFunction(() => !window.playback, undefined, { timeout: 1000 });
    await page.waitForTimeout(350);
    await page.evaluate(() => { window.level.value = 0; });
  }
  await interrupt();
  await page.waitForFunction(() => window.playback);
  transcript = "Ехать в центр";
  await interrupt();
  await page.getByText("Слушаю вас", { exact: true }).waitFor();
  await page.waitForTimeout(1300);
  assert.deepEqual(commands, ["Где спрос?"]);
  transcript = "Сколько я заработал?";
  await speak(page);
  await page.waitForFunction(() => window.playback);
  assert.deepEqual(commands, ["Где спрос?", "Сколько я заработал?"]);
});

test("mobile replies release the microphone and automatically listen for the next command", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true, mobileAudio: true, holdSpeech: true, disableBargeIn: true });
  await page.route("**/api/voice/transcribe/**", route =>
    route.fulfill({ json: { transcript: "Где спрос?", model: "test", stt_latency_ms: 1 } }));
  await page.locator(".assistant-entry").click();
  // Greeting, followed by two hands-free turns.
  for (let turn = 0; turn < 3; turn++) {
    if (turn) await speak(page);
    await page.waitForFunction(() => window.playback);
    assert.deepEqual(await page.evaluate(() => window.routeAtPlayback), { type: "playback", recording: false });
    await page.evaluate(() => window.playback.onended());
    await page.waitForFunction(() => navigator.audioSession.type === "auto" &&
      window.tracks.some(track => track.readyState === "live"));
  }
});

test("processing and spoken replies keep one device and one microphone setting", async t => {
  const page = await setup(t, { holdSpeech: true });
  let release;
  let count = 0;
  await page.route("**/api/voice/transcribe/**", async route => {
    count++;
    assert.match(route.request().headers()["content-type"], /multipart\/form-data/);
    await new Promise(resolve => { release = resolve; });
    await route.fulfill({ json: { transcript: "Где спрос?", model: "test", stt_latency_ms: 1 } });
  });
  await page.waitForFunction(() => document.querySelector(".phone-caption h3")?.textContent === "Слушаю вас");
  await page.waitForTimeout(1200);
  assert.equal(count, 0);
  await speak(page);
  await page.getByText("Распознаю речь…", { exact: true }).waitFor();
  assert.equal(await micState(page), "true");
  assert.equal(await page.evaluate(() => window.tracks[0].readyState), "live");
  release();
  await page.waitForFunction(() => window.playback);
  assert.equal(await micState(page), "true");
  await page.evaluate(() => window.playback.onended());
  await page.getByText("Слушаю вас", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.requests), 1);
  assert.equal(count, 1);
  await speak(page);
  await page.getByText("Распознаю речь…", { exact: true }).waitFor();
  assert.equal(count, 2);
  assert.equal(await page.evaluate(() => window.requests), 1);
  release();
});

test("mute during transcription survives reply and a round trip through the orb", async t => {
  const page = await setup(t, { width: 1280 });
  let release;
  await page.route("**/api/voice/transcribe/**", async route => {
    await new Promise(resolve => { release = resolve; });
    await route.fulfill({ json: { transcript: "Проверка", model: "test", stt_latency_ms: 1 } });
  });
  await speak(page);
  await page.getByText("Распознаю речь…", { exact: true }).waitFor();
  await page.locator(".mic-toggle").click();
  await page.waitForFunction(() => window.tracks[0].readyState === "ended");
  release();
  await page.getByText("Микрофон выключен", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Перейти в переписку" }).click();
  assert.equal(await micState(page), "false");
  await page.getByText("Проверка", { exact: false }).first().waitFor();
  await page.locator(".orb-return").click();
  assert.equal(await micState(page), "false");
  assert.equal(await page.evaluate(() => window.requests), 1);
  await page.locator(".mic-toggle").click();
  await page.waitForFunction(() => window.tracks.length === 2);
  assert.equal(await micState(page), "true");
});

test("typing stays in voice; exit discards unfinished audio and keeps chat and draft", async t => {
  const page = await setup(t);
  let uploads = 0;
  await page.route("**/api/voice/transcribe/**", route => { uploads++; return route.abort(); });
  await page.waitForFunction(() => window.tracks.length === 1);
  const input = page.locator(".phone-compose input");
  await input.fill("Сколько я заработал?");
  assert.equal(await micState(page), "true");
  await input.press("Enter");
  await page.locator(".phone-caption").getByText(/Ответ сервера о спросе/).waitFor();
  await page.getByRole("button", { name: "Перейти в переписку" }).click();
  await page.locator(".phone-history").getByText(/Ответ сервера о спросе/).waitFor();
  await page.getByRole("button", { name: "Вернуться к разговору" }).click();
  await page.locator(".phone-caption").waitFor();
  assert.equal(await page.evaluate(() => window.requests), 1);
  assert.equal(await micState(page), "true");
  await input.fill("Черновик");
  await page.evaluate(() => { window.level.value = 0.4; });
  await page.waitForTimeout(300);
  await page.locator(".voice-exit").click();
  await page.waitForFunction(() => window.tracks.every(track => track.readyState === "ended"));
  await page.locator(".phone-history").getByText(/Ответ сервера о спросе/).waitFor();
  assert.equal(await input.inputValue(), "Черновик");
  assert.equal(await page.locator(".mic-toggle").count(), 0);
  assert.equal(uploads, 0);
});

test("chat docks its orb in the header and keeps active voice controls on one input row", async t => {
  const page = await setup(t);
  const composer = page.locator(".phone-compose");
  const input = composer.getByRole("textbox");
  const send = composer.getByRole("button", { name: "Отправить", exact: true });
  await composer.locator(".mic-toggle").waitFor();
  await composer.locator(".voice-exit").waitFor();
  assert.equal(await page.locator(".phone-header .voice-orb").count(), 0);
  await page.locator(".phone-header").getByRole("button", { name: "Включить автоотклик" }).waitFor();
  await page.locator(".orb-open").click();
  const header = page.locator(".phone-header");
  await header.getByRole("button", { name: "Вернуться к разговору" }).waitFor();
  await composer.locator(".mic-toggle").click();
  await header.getByText("Микрофон выключен").waitFor();
  assert.equal(await composer.getByRole("button").count(), 2);
  await input.fill("   ");
  assert.equal(await send.count(), 0);
  await input.fill("Где выше спрос?");
  await send.waitFor();
  const box = await input.boundingBox();
  for (const button of await composer.getByRole("button").all()) {
    const bounds = await button.boundingBox();
    assert.ok(Math.abs(bounds.y + bounds.height / 2 - box.y - box.height / 2) < 1);
  }
  await composer.locator(".voice-exit").click();
  await header.getByRole("button", { name: "Начать голосовой разговор" }).waitFor();
  assert.ok((await input.boundingBox()).width > box.width);
  await send.click();
  await page.locator(".phone-history").getByText(/Ответ сервера о спросе/).waitFor();
  assert.equal(await composer.getByRole("button").count(), 0);
});

test("exit during permission prompt releases a late stream", async t => {
  const page = await setup(t, { slowPermission: true });
  await page.waitForFunction(() => Boolean(window.grant));
  await page.locator(".voice-exit").click();
  await page.evaluate(() => window.grant());
  await page.waitForFunction(() => window.tracks[0]?.readyState === "ended");
  assert.equal(await page.evaluate(() => window.requests), 1);
});

test("voice panel stays above the ride sheet during pickup, waiting and the trip", async t => {
  const page = await setup(t, { startOnMap: true });
  await acceptOrder(page, "Иван");
  await page.locator('.ride-workspace[data-stage="pickup"]').waitFor();
  await startOnMap(page);
  for (const [stage, next] of [["pickup", "Я на месте"], ["waiting", "Начать поездку"], ["trip", null]]) {
    const screen = page.locator(`.ride-workspace[data-stage="${stage}"]`);
    await screen.waitFor();
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      const gap = await screen.evaluate(el =>
        el.querySelector(".ride-sheet").getBoundingClientRect().top -
        el.querySelector('.map-controls[data-voice="true"]').getBoundingClientRect().bottom);
      assert.ok(gap >= 16, `${stage}, ${width}px: gap ${gap}px`);
    }
    if (next) await screen.getByRole("button", { name: next, exact: true }).click();
  }
});

test("offer cards overlay a fixed map; declining and replaying offers works at mobile and desktop widths", async t => {
  const page = await setup(t, { startOnMap: true, realCommands: true });
  const phone = page.locator(".driver-phone");
  await page.evaluate(() => document.fonts.ready);
  const geometry = locator => locator.evaluate(el => [el.clientWidth, el.clientHeight]);
  async function demandMapSize() {
    await phone.getByRole("button", { name: "Открыть карту спроса" }).click();
    const map = phone.getByRole("region", { name: "Карта спроса и заработка" });
    const size = await geometry(map);
    await map.getByRole("button", { name: "Вернуться в ленту" }).click();
    return size;
  }
  async function orderMapSize() {
    await phone.locator('[data-order-id="market"] .demo-order-row-trigger').click();
    const sheet = page.getByRole("dialog", { name: "Заказ", exact: true });
    const size = await geometry(sheet.locator(".demo-order-sheet-map .order-map"));
    await sheet.getByRole("button", { name: "Закрыть", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
    return size;
  }
  for (const width of [320, 360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await phone.scrollIntoViewIfNeeded();
    const before = await checkHomeFeed(page, []);
    assert.ok(before.feed_ids.includes("theatre"));
    assert.ok(await phone.locator(".order-feed").evaluate(el => el.scrollWidth <= el.clientWidth));
    await phone.locator("[data-order-id]").last().scrollIntoViewIfNeeded();
    assert.ok(await phone.locator(".order-feed").evaluate(el => el.scrollTop > 0));
    const demandSize = await demandMapSize();
    const routeSize = await orderMapSize();
    assert.ok([...demandSize, ...routeSize].every(value => value > 0));
    await enterAssistant(page);
    await page.getByRole("button", { name: "Завершить голосовой режим" }).click();
    const input = page.getByRole("textbox", { name: "Сообщение водителя" });
    await input.fill("Пропусти Ивана");
    await input.press("Enter");
    await page.getByRole("log").getByText("Заказ отклонён.", { exact: false }).waitFor();
    await page.getByRole("button", { name: "К карте заказов" }).click();
    await checkHomeFeed(page, ["theatre"]);
    assert.deepEqual(await demandMapSize(), demandSize);
    assert.deepEqual(await orderMapSize(), routeSize);
    const reset = page.getByRole("button", { name: "Начать заново", exact: true }).filter({ visible: true });
    if (!await reset.count()) await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await Promise.all([page.waitForNavigation(), reset.click()]);
    await phone.locator('[data-order-id="theatre"]').waitFor();
    await checkHomeFeed(page, []);
  }
});

test("driver can postpone a break or pause the shift after reporting fatigue", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true, realCommands: true });
  const reminder = page.getByRole("region", { name: "Перерыв" });
  for (const choice of ["Через 30 минут", "На паузу"]) {
    await enterAssistant(page);
    const message = page.getByRole("textbox", { name: "Сообщение водителя" });
    await message.fill("Я устала");
    await message.press("Enter");
    await page.getByRole("log").getByText(/остановиться в безопасном месте/i).last().waitFor();
    await page.getByRole("button", { name: "К карте заказов" }).click();
    if (choice === "Через 30 минут") await page.reload({ waitUntil: "domcontentloaded" });
    await reminder.getByRole("button", { name: choice }).click();
    await reminder.waitFor({ state: "hidden" });
    await page.getByRole("status").filter({ hasText: choice === "На паузу" ? "Смена на паузе" : "Напомню через полчаса" }).waitFor();
  }
});

test("district drive hides the header, filters and bottom navigation until the driver cancels the route", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true });
  const nav = page.getByRole("navigation", { name: "Разделы приложения" });
  await nav.waitFor();
  const url = new URL(page.url());
  url.searchParams.set("district", "Центр");
  await page.goto(url.href, { waitUntil: "domcontentloaded" });
  const cancel = page.getByRole("button", { name: "Отменить маршрут" });
  await cancel.waitFor();
  assert.equal(await page.locator(".demo-driver-header, .demo-driver-filters, .demo-driver-footer, .demo-device-top").count(), 0);
  await cancel.click();
  await cancel.waitFor({ state: "hidden" });
  await nav.getByRole("button", { name: "Лента заказов" }).waitFor();
  await page.getByRole("switch", { name: "Уведомления о новых заказах" }).waitFor();
  await page.getByRole("group", { name: "Тип заказов" }).waitFor();
});

test("district drive uses the full smart notice while busy and continues after a skip", async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true });
  const url = new URL(page.url());
  url.searchParams.set("district", "Центр");
  await page.goto(url.href, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Отменить маршрут" }).waitFor();
  const notice = page.getByRole("dialog", { name: "Новый заказ" });
  await notice.waitFor({ timeout: 30000 });
  await notice.locator(".demo-order-sheet-map").waitFor();
  await notice.getByRole("button", { name: "Голосовой помощник" }).waitFor();
  assert.equal(await notice.locator(".demo-order-countdown").count(), 1);
  assert.equal(await notice.getByRole("group", { name: "Предложить свою цену" }).getByRole("button").count(), 3);
  await notice.getByRole("button", { name: "Пропустить" }).click();
  await notice.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Отменить маршрут" }).waitFor();
  await notice.waitFor({ timeout: 30000 });
  await notice.getByRole("button", { name: /^Принять за/ }).click();
  await page.getByText("Двигайтесь к пассажиру", { exact: true }).waitFor();
});

test("driver confirms the trip and rates the order from the feed", async t => {
  const page = await setup(t, { width: 360, startOnMap: true, waitForAvatar: true });
  const button = name => page.getByRole("button", { name, exact: true });
  await page.locator(".demo-order-row-trigger").first().click();
  await page.getByRole("dialog").getByRole("button", { name: /^Принять за/ }).click();
  await page.getByText("Предложение отправлено", { exact: true }).waitFor();
  await page.getByText("Двигайтесь к пассажиру", { exact: true }).waitFor();
  await page.getByRole("timer").waitFor();
  await button("Отменить поездку").click();
  const cancel = page.getByRole("dialog", { name: "Почему вы отменили заказ?" });
  await cancel.getByRole("button", { name: "Неверный адрес" }).waitFor();
  await cancel.getByRole("button", { name: "Отмена", exact: true }).click();
  await button("Развернуть детали").click();
  await button("Уточнить место встречи").click();
  assert.equal(await page.getByRole("textbox", { name: "Сообщение пассажиру" }).inputValue(), "У какого входа вы ждёте?");
  await button("Вернуться к заказу").click();
  await button("Я на месте").click();
  await page.getByRole("img", { name: "Ждём пассажира" }).waitFor();
  await button("Чат с пассажиром").click();
  await button("Я на месте").click();
  await button("Отправить пассажиру").click();
  await page.getByRole("log").getByText(/Я на месте/).waitFor();
  await button("Вернуться к заказу").click();
  await button("Начать поездку").click();
  await page.getByText("Двигайтесь к месту назначения", { exact: true }).waitFor();
  await button("Завершить поездку").click();
  const confirmation = page.getByRole("dialog", { name: "Вы выполнили заказ?" });
  await confirmation.getByRole("button", { name: "Нет", exact: true }).click();
  await page.getByRole("dialog", { name: /когда довезёте/ }).getByRole("button", { name: "Закрыть" }).click();
  await button("Завершить поездку").click();
  await confirmation.getByRole("button", { name: "Да", exact: true }).click();
  const rating = page.getByRole("dialog", { name: "Оцените заказ" });
  await rating.waitFor();
  assert.equal(await rating.getByRole("group", { name: "Оценка заказа" }).getByRole("button").count(), 5);
  await rating.getByRole("button", { name: "5 из 5" }).click();
  await page.getByText("Спасибо за оценку", { exact: true }).waitFor();
  await page.locator('.ride-workspace[data-stage="offer"]').waitFor();
  const advice = page.getByRole("region", { name: "Совет Драйви после высадки" });
  await advice.getByText("Лучше остаться здесь").waitFor();
  await advice.getByRole("button", { name: "Понятно" }).click();
  await advice.waitFor({ state: "hidden" });
});

async function checkParkRelocation(t, confirmation) {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true, realCommands: true });
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Настройки").click();
  await page.getByRole("checkbox", { name: "Голосовые советы между разговорами" }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Закрыть" }).click();
  await page.getByRole("article", { name: "Заказ · Павел", exact: true }).getByRole("button").click();
  await page.getByRole("dialog").getByRole("button", { name: /^Принять за/ }).click();
  await button("Я на месте").click();
  await button("Начать поездку").click();
  await button("Завершить поездку").click();
  await page.getByRole("dialog", { name: "Вы выполнили заказ?" }).getByRole("button", { name: "Да", exact: true }).click();
  const speech = page.waitForRequest(req => req.url().includes("/synthesize/") && req.postDataJSON()?.text?.includes("Выше спрос"));
  await page.getByRole("dialog", { name: "Оцените заказ" }).getByRole("button", { name: "Пропустить" }).click();
  const advice = page.getByRole("region", { name: "Совет Драйви после высадки" });
  await advice.getByText("Лучше в район «Центр»").waitFor();
  assert.match(await advice.innerText(), /Дорога — \d+ мин/);
  await speech;
  assert.equal(await button("Отменить маршрут").count(), 0);
  if (confirmation === "Поехать") {
    await advice.getByRole("button", { name: confirmation }).click();
  } else {
    await enterAssistant(page);
    const input = page.getByRole("textbox", { name: "Сообщение водителя" });
    await input.fill(confirmation);
    await input.press("Enter");
  }
  await button("Отменить маршрут").waitFor();
  await page.getByText("В район «Центр»", { exact: true }).waitFor();
  await advice.waitFor({ state: "hidden" });
}

test("after a park dropoff the driver can take the suggested route by button", t => checkParkRelocation(t, "Поехать"));
test("after a park dropoff the assistant understands Поехали туда", t => checkParkRelocation(t, "Поехали туда"));

// Expected estimates use the imported case archive (zone_demand and zone_distances).
for (const [order, title, voice] of [["54077", "Лучше переехать в зону 12", false], ["54077", "Лучше переехать в зону 12", true], ["411236", "Лучше остаться в зоне 14", false]]) {
  test(`CSV shift 65266 gives relocation advice after order ${order}${voice ? " by voice" : ""}`, { skip: !process.env.DRIVEE_TEST_ARCHIVE }, async t => {
    const page = await setup(t, { startOnMap: true, waitForAvatar: true, realCommands: true });
    await page.goto(new URL("/replay/?shift=65266", page.url()).href);
    const button = name => page.getByRole("button", { name, exact: true });
    await page.getByRole("article", { name: `Заказ · Заказ №${order}`, exact: true }).getByRole("button").click();
    await page.getByRole("dialog").getByRole("button", { name: /^Принять за/ }).click();
    await button("Я на месте").click();
    await button("Начать поездку").click();
    await button("Завершить поездку").click();
    await page.getByRole("dialog", { name: "Вы выполнили заказ?" }).getByRole("button", { name: "Да", exact: true }).click();
    const rating = page.getByRole("dialog", { name: "Оцените заказ" });
    await rating.getByRole("button", { name: order === "54077" ? "Пропустить" : "5 из 5" }).click();
    const advice = page.getByRole("region", { name: "Совет Драйви после высадки" });
    await advice.getByText(title, { exact: true }).waitFor();
    if (order === "54077") {
      assert.match(await advice.innerText(), /15 мин.*ехать 4 мин.*около 5 мин/s);
      await button("Настройки").click();
      await page.getByRole("checkbox", { name: "Голосовые советы между разговорами" }).check();
      const speech = page.waitForRequest(req => req.url().includes("/synthesize/") &&
        req.postDataJSON()?.text?.includes("Рекомендую зону 12"));
      await page.getByRole("dialog").getByRole("button", { name: "Закрыть" }).click();
      await speech;
      if (voice) {
        await enterAssistant(page);
        const input = page.getByRole("textbox", { name: "Сообщение водителя" });
        await input.fill("Поехали туда");
        await input.press("Enter");
      } else {
        await advice.getByRole("button", { name: "Искать заказы по пути" }).click();
      }
      await page.locator(".enroute-control").getByText("Зона 12", { exact: true }).waitFor();
    } else {
      await advice.getByRole("button", { name: "Понятно" }).click();
    }
    await advice.waitFor({ state: "hidden" });
  });
}

test("CSV demand question opens zone demand and searches the suggested zone", { skip: !process.env.DRIVEE_TEST_ARCHIVE }, async t => {
  const page = await setup(t, { startOnMap: true, waitForAvatar: true, realCommands: true });
  await page.goto(new URL("/replay/?shift=65266", page.url()).href);
  await enterAssistant(page);
  const input = page.getByRole("textbox", { name: "Сообщение водителя" });
  await input.fill("Где сейчас больше заказов?");
  await input.press("Enter");
  const demand = page.getByRole("article", { name: "Спрос по зонам" });
  const text = await demand.getByRole("status").filter({ hasText: /Зона \d+/u }).innerText();
  const zone = text.match(/Зона \d+/u)?.[0];
  assert.ok(zone, text);
  await demand.getByRole("button", { name: "Искать заказы по пути" }).click();
  await page.locator(".enroute-control").getByText(zone, { exact: true }).waitFor();
  await page.getByRole("button", { name: "Выключить заказы по пути" }).click();
  await page.getByRole("button", { name: "Открыть карту спроса" }).click();
  await demand.getByRole("button", { name: "Через полчаса" }).click();
  await demand.getByRole("status").filter({ hasText: /через полчаса/i }).waitFor();
});

test("360px order flow changes shortcuts and requires confirmation before a demo passenger message", async t => {
  const page = await setup(t, { width: 360, startOnMap: true });
  const card = page.getByRole("article", { name: "Демозаказ" });
  const suggestions = page.getByRole("group", { name: "Быстрые вопросы" });
  const offer = page.getByRole("article", { name: "Заказ · Анна" });
  await offer.getByText("500 ₽", { exact: true }).waitFor();
  await offer.getByText("1,2 км").waitFor();
  await enterAssistant(page);
  assert.deepEqual(await suggestions.getByRole("button").allTextContents(), [
    "Включи автоотклик", "Какой заказ лучше?", "Где выше спрос?",
    "Сколько я заработал?", "Подведи итоги смены", "Какие события сегодня?",
  ]);
  assert.equal(await card.count(), 0);
  await page.getByRole("button", { name: "К карте заказов" }).click();
  await proposeFare(page, "Анна", 550);
  await page.getByRole("region", { name: "Принятый заказ" }).waitFor();
  await card.getByText("550 ₽", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Чат с пассажиром" }).click();
  await page.getByRole("heading", { name: "Анна" }).waitFor();
  await page.getByRole("button", { name: "Вернуться к заказу" }).click();
  await enterAssistant(page);
  const notify = suggestions.getByRole("button", { name: /Сообщить пассажиру/ });
  await notify.click();
  await page.getByRole("log").getByText(/Здравствуйте! Я на месте/).waitFor();
  await suggestions.getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("log").getByText(/Отменено/).waitFor();
  await notify.click();
  await suggestions.getByRole("button", { name: "Отправь", exact: true }).click();
  await page.getByText(/Сообщение отправлено в демо:/).waitFor();
  assert.equal(await notify.count(), 0);
  assert.equal(await page.evaluate(() => window.requests), 2);
  await page.getByRole("button", { name: "К карте заказов" }).click();
  await page.getByRole("button", { name: "Чат с пассажиром" }).click();
  const passengerHistory = page.getByRole("log", { name: "Сообщения пассажиру" });
  await passengerHistory.getByText(/Здравствуйте! Я на месте/).waitFor();
  assert.equal(await passengerHistory.locator("p").count(), 1);
  await page.getByRole("textbox", { name: "Сообщение пассажиру" }).fill("Слева от входа.");
  await page.getByRole("button", { name: "Отправить пассажиру" }).click();
  await passengerHistory.getByText(/Слева от входа/).waitFor();
  await page.getByRole("button", { name: "Вернуться к заказу" }).click();
  await card.getByText("550 ₽", { exact: true }).waitFor();
  await enterAssistant(page);
  assert.equal(await page.locator(".phone-history").getByText(/Слева от входа/).count(), 0);

  await page.locator(".orb-return").click();
  const form = page.locator(".phone-compose");
  const metrics = await form.evaluate(form => {
    const input = form.querySelector("input");
    const style = getComputedStyle(input);
    const context = document.createElement("canvas").getContext("2d");
    context.font = style.font;
    const rect = input.getBoundingClientRect();
    const mic = form.querySelector(".mic-toggle").getBoundingClientRect();
    const exit = form.querySelector(".voice-exit").getBoundingClientRect();
    return {
      viewport: innerWidth, pageWidth: document.documentElement.scrollWidth,
      available: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      required: context.measureText(input.placeholder).width,
      inOrder: rect.right <= mic.left && mic.right <= exit.left,
      oneRow: Math.abs(rect.y + rect.height / 2 - exit.y - exit.height / 2) < 1,
    };
  });
  assert.equal(metrics.viewport, 360);
  assert.equal(metrics.pageWidth, 360);
  assert.ok(metrics.available >= metrics.required && metrics.inOrder && metrics.oneRow, JSON.stringify(metrics));
  t.diagnostic(`360px: placeholder needs ${metrics.required.toFixed(1)}px; available ${metrics.available}px`);
});

test("permission denial offers an explicit retry and text still works", async t => {
  const page = await setup(t, { denied: true });
  await page.getByText("Микрофон выключен", { exact: true }).waitFor();
  assert.equal(await micState(page), "false");
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.requests), 1);
  await page.locator(".mic-toggle").click();
  await page.waitForFunction(() => window.requests === 2);
  await page.locator(".phone-compose input").fill("Где спрос?");
  await page.locator(".phone-compose input").press("Enter");
  await page.getByRole("button", { name: "Перейти в переписку" }).click();
  await page.locator(".phone-history").getByText(/Ответ сервера о спросе/).waitFor();
});

test("rapid mute changes while permission is pending never attach an obsolete track", async t => {
  const page = await setup(t, { slowPermission: true });
  await page.waitForFunction(() => Boolean(window.grant));
  await page.evaluate(() => { window.firstGrant = window.grant; });
  const mic = page.locator(".mic-toggle");
  await mic.click();
  await mic.click();
  await page.waitForFunction(() => window.requests === 2);
  await page.evaluate(() => window.grant());
  await page.getByText("Слушаю вас", { exact: true }).waitFor();
  await page.evaluate(() => window.firstGrant());
  await page.waitForFunction(() => window.tracks.length === 2 && window.tracks[1].readyState === "ended");
  assert.equal(await page.evaluate(() => window.tracks[0].readyState), "live");
  await mic.click();
  await page.waitForFunction(() => window.tracks.every(track => track.readyState === "ended"));
  assert.equal(await micState(page), "false");
});

test("the chat shows plain text and uses the voice version for both playback modes", async t => {
  const page = await setup(t, { startInChat: true });
  const answer = "Подача — 800 м.";
  const speech = "[спокойно] Подача — восемьсот метров.";
  await page.route("**/api/voice/answer/**", route => route.fulfill({
    json: { answer, tts_text: speech, status: "ok" },
  }));
  await page.route("**/api/voice/synthesize/**", route => route.fulfill({
    contentType: "audio/mpeg", body: Buffer.from("test audio"),
  }));

  const input = page.getByRole("textbox", { name: "Сообщение водителя" });
  await input.fill("Далеко подавать?");
  await input.press("Enter");
  await page.getByRole("log").getByText(answer, { exact: false }).waitFor();
  assert.equal(await page.getByRole("log").getByText(speech, { exact: false }).count(), 0);
  const manualPlayback = page.waitForRequest("**/api/voice/synthesize/**");
  await page.getByRole("button", { name: "Прослушать ответ" }).click();
  assert.equal((await manualPlayback).postDataJSON().text, speech);

  await page.getByRole("button", { name: "Начать голосовой разговор" }).click();
  const automaticPlayback = page.waitForRequest("**/api/voice/synthesize/**");
  await input.fill("Повтори расстояние.");
  await input.press("Enter");
  assert.equal((await automaticPlayback).postDataJSON().text, speech);
});

test("partial provider answer is shown as failure and never synthesized", async t => {
  const page = await setup(t);
  await page.route("**/api/voice/answer/**", route => route.fulfill({
    json: { answer: "Резервный ответ", status: "partial" },
  }));
  let syntheses = 0;
  page.on("request", request => { if (request.url().includes("/api/voice/synthesize/")) syntheses++; });
  await page.locator(".phone-compose input").fill("Проверка");
  await page.locator(".phone-compose input").press("Enter");
  await page.locator(".orb-open").click();
  await page.getByRole("log").getByText(/Не удалось получить ответ/).waitFor();
  assert.equal(await page.getByText("Резервный ответ").count(), 0);
  assert.equal(syntheses, 0);
});
