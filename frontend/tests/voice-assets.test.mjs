import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const catalog = JSON.parse(await readFile(new URL("../../backend/voice/clip_phrases.json", import.meta.url), "utf8"));
const publicDir = new URL("../public/", import.meta.url);

function pathFor(text) {
  const key = createHash("sha256").update([catalog.model, catalog.reference_id, text].join("\n")).digest("hex");
  return `voice/${key.slice(0, 24)}.mp3`;
}

test("every published phrase variant resolves to a nonempty MP3 with an audio frame", async () => {
  const canonical = new Set();
  for (const group of [...catalog.groups, ...Object.values(catalog.mode_replies).map(text => [text])]) {
    assert.ok(group.length > 0);
    assert.ok(!canonical.has(group[0]), `Duplicate reply: ${group[0]}`);
    canonical.add(group[0]);
    assert.equal(new Set(group).size, group.length, `Repeated wording: ${group[0]}`);
    for (const text of group) {
      assert.ok(text.trim());
      const file = await readFile(new URL(pathFor(text), publicDir));
      // Skip an optional ID3v2 tag before checking the MPEG frame sync and Layer III bits.
      let offset = 0;
      if (file.toString("ascii", 0, 3) === "ID3") {
        const tagSize = file.subarray(6, 10).reduce((size, byte) => size * 128 + byte, 0);
        offset = 10 + tagSize + (file[3] === 4 && (file[5] & 0x10) ? 10 : 0);
      }
      assert.ok(file.length > offset + 4 && file[offset] === 0xff && (file[offset + 1] & 0xe6) === 0xe2,
        `Missing MPEG Layer III frame: ${text}`);
    }
  }
});

test("the web preload list matches the reviewed catalog and deployed voice", async () => {
  const preload = JSON.parse(await readFile(new URL("voice/preload.json", publicDir), "utf8"));
  const phrases = new Set(catalog.groups.flat());
  for (const text of catalog.preload) assert.ok(phrases.has(text), text);
  const mode = JSON.parse(await readFile(new URL("voice/mode-replies.json", publicDir), "utf8"));
  assert.deepEqual(mode, Object.fromEntries(Object.entries(catalog.mode_replies)
    .map(([key, text]) => [key, { text, url: "/" + pathFor(text) }])));
  assert.deepEqual(preload, [...catalog.preload, ...Object.values(catalog.mode_replies)].map(text => "/" + pathFor(text)));
});

test("all button greetings have distinct local MP3 recordings", async () => {
  const greetings = JSON.parse(await readFile(new URL("voice/greetings.json", publicDir), "utf8"));
  assert.ok(greetings.length > 1);
  assert.equal(new Set(greetings.map(clip => clip.url)).size, greetings.length);
  for (const { text, url } of greetings) {
    assert.equal(url, "/" + pathFor(text));
    const audio = await readFile(new URL(url.slice(1), publicDir));
    assert.ok(audio.length > 512, text);
  }
});
