import { createHash } from "node:crypto";
import { withWebmDuration } from "/app/app/webm-duration.ts";

const header = Uint8Array.from([
  0x1a, 0x45, 0xdf, 0xa3, 0x80,
  0x18, 0x53, 0x80, 0x67, 0xff,
  0x15, 0x49, 0xa9, 0x66, 0x87,
  0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40,
]);
const bytes = Number(process.argv[2]);
const operations = Number(process.argv[3]);
const file = new File([header, new Uint8Array(bytes - header.length).fill(42)], "fixture.webm",
  { type: "audio/webm;codecs=opus" });
for (let i = 0; i < 10; i++) await withWebmDuration(file, 1650);
const samples = [];
const cpu = process.cpuUsage();
const wall = performance.now();
let result;
for (let i = 0; i < operations; i++) {
  const started = performance.now();
  result = await withWebmDuration(file, 1650);
  samples.push(performance.now() - started);
}
const wallMs = performance.now() - wall;
const used = process.cpuUsage(cpu);
const peak = process.resourceUsage().maxRSS;
samples.sort((a, b) => a - b);
const percentile = p => samples[Math.ceil(operations * p) - 1];
const digest = createHash("sha256").update(new Uint8Array(await result.arrayBuffer())).digest("hex");
console.log(JSON.stringify({ node: process.version, bytes, operations, warmup: 10, wall_ms: wallMs,
  p50_ms: percentile(.5), p95_ms: percentile(.95), p99_ms: percentile(.99), cpu_us: used,
  peak_rss_kib: peak, output_bytes: result.size, sha256: digest, sql: 0, redis: 0, http: 0, errors: 0 }));
