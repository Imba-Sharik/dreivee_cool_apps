const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const origin = "http://localhost:30103";
  const evidence = process.argv[2];
  const browser = await chromium.launch({ channel: "chrome", args: ["--disable-gpu"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    page.setDefaultTimeout(15000);
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      return url.origin === origin ? route.continue() : route.abort();
    });
    page.on("pageerror", error => console.error("pageerror", error.message));
    page.on("requestfailed", request => {
      if (request.url().startsWith(origin)) console.error("requestfailed", new URL(request.url()).pathname, request.failure());
    });
    page.on("response", response => {
      if (response.url().startsWith(origin + "/api/") && response.request().method() === "POST") {
        console.log("POST", new URL(response.url()).pathname, response.status());
      }
    });
    await page.goto(origin + "/replay/");
    for (const name of ["feed_snapshots", "orders", "smart_notifications"]) {
      await page.locator(`input[name="${name}"]`).setInputFiles(resolve("qa/e2e/fixtures/stage-09", name + ".csv"));
    }
    const start = page.getByRole("button", { name: "Запустить смену", exact: true })
      .and(page.locator("button:enabled"));
    await start.waitFor();
    assert.deepEqual(await start.evaluate(button => [...button.form.querySelectorAll("input[type=file]")]
      .map(input => [input.name, input.files.length, input.validity.valid])),
      [["feed_snapshots", 1, true], ["smart_notifications", 1, true], ["orders", 1, true]]);
    const [created] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/api/demo/replay/final/") && r.request().method() === "POST"),
      start.evaluate(button => button.form.requestSubmit(button)),
    ]);
    assert.equal(created.status(), 201);
    const { session, state } = await created.json();
    assert.deepEqual(state.feed_ids, ["901", "902"]);
    const snapshotUrl = origin + `/api/demo/replay/${session}/`;
    const stranger = await browser.newContext();
    try {
      assert.equal((await stranger.request.get(snapshotUrl)).status(), 404);
    } finally { await stranger.close(); }
    await page.getByRole("heading", { name: "Финальная смена" }).waitFor();
    await Promise.all([page.waitForResponse(r => r.url() === snapshotUrl && r.status() === 200), page.reload()]);
    await page.locator(".demo-order-row-trigger").first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Принять за 610 ₽" }).click();
    for (const name of ["Я на месте", "Начать поездку", "Завершить поездку"]) {
      await page.getByRole("button", { name, exact: true }).click();
    }
    await page.getByRole("heading", { name: "Поездка завершена" }).waitFor();
    const completed = await (await page.request.get(snapshotUrl)).json();
    assert.equal(completed.state.stage, "completed");
    assert.deepEqual(completed.state.completed_fares, { "901": 610 });
    await page.screenshot({ path: resolve(evidence, "new-replay-completed.png") });
    console.log(JSON.stringify({ importStatus: 201, initialFeed: state.feed_ids, reload: 200, foreign: 404,
      stage: completed.state.stage, completedFares: completed.state.completed_fares }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
