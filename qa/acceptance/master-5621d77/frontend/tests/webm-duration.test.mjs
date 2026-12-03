import assert from "node:assert/strict";
import { test } from "node:test";
import { withWebmDuration } from "../app/webm-duration.ts";

const liveHeader = [
  0x1a, 0x45, 0xdf, 0xa3, 0x80, // EBML
  0x18, 0x53, 0x80, 0x67, 0xff, // Segment with unknown size
  0x15, 0x49, 0xa9, 0x66, 0x87, // Segment Info
  0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, // 1 ms timestamp scale
];

test("adds duration to a live WebM header without touching audio bytes", async () => {
  const audio = [0x1f, 0x43, 0xb6, 0x75, 0x82, 0x12, 0x34];
  const file = new File([Uint8Array.from([...liveHeader, ...audio])], "voice.webm", { type: "audio/webm" });
  const fixed = await withWebmDuration(file, 1650);
  const bytes = new Uint8Array(await fixed.arrayBuffer());
  assert.equal(bytes[14], 0x92);
  assert.deepEqual([...bytes.slice(liveHeader.length, liveHeader.length + 3)], [0x44, 0x89, 0x88]);
  assert.equal(new DataView(bytes.buffer).getFloat64(liveHeader.length + 3), 1650);
  assert.deepEqual([...bytes.slice(-audio.length)], audio);
  assert.equal(await withWebmDuration(fixed, 1700), fixed);
});

test("leaves other formats and incomplete WebM metadata untouched", async () => {
  for (const type of ["audio/mp4", "audio/webm"]) {
    const file = new File([Uint8Array.from(liveHeader.slice(0, -1))], "voice", { type });
    assert.equal(await withWebmDuration(file, 1500), file);
  }
});

test("handles the leading Void reservation Chrome emits for microphone recordings", async () => {
  const withVoid = [...liveHeader.slice(0, 10), 0xec, 0x81, 0, ...liveHeader.slice(10)];
  const file = new File([Uint8Array.from(withVoid)], "voice.webm", { type: "audio/webm" });
  const fixed = await withWebmDuration(file, 1650);
  const bytes = await fixed.arrayBuffer();
  assert.equal(new DataView(bytes).getFloat64(withVoid.length + 3), 1650);
});

test("replaces Chrome's one-tick duration placeholder in place", async () => {
  const header = [...liveHeader, 0x44, 0x89, 0x84, 0x3f, 0x80, 0, 0];
  header[14] += 7;
  const file = new File([Uint8Array.from(header)], "voice.webm", { type: "audio/webm" });
  const fixed = await withWebmDuration(file, 1850);
  assert.equal(fixed.size, file.size);
  assert.equal(new DataView(await fixed.arrayBuffer()).getFloat32(liveHeader.length + 3), 1850);
});
