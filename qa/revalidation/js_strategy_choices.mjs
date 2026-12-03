import { baselineA, baselineB, baselineC, currentPolicy, potentialHourly } from "../backtesting/runner.mjs";

const started = process.hrtime.bigint();
const cpuStarted = process.cpuUsage();
let peakRss = process.memoryUsage().rss;
let input = "";
for await (const chunk of process.stdin) input += chunk;
const events = JSON.parse(input);
const output = events.map(({ candidates }) => {
  const choice = order => order ? ({ id: order.id, hourly: potentialHourly(order) }) : null;
  const ranking = currentPolicy(candidates, {});
  return {
    A: choice(baselineA(candidates)),
    B: choice(baselineB(candidates)),
    C: choice(baselineC(candidates)),
    D: ranking.length ? { id: ranking[0].id, hourly: ranking[0].hourly } : null,
    ranking: ranking.map(row => ({ id: row.id, hourly: row.hourly, price: row.price })),
  };
});
peakRss = Math.max(peakRss, process.memoryUsage().rss);
const cpu = process.cpuUsage(cpuStarted);
process.stdout.write(JSON.stringify({ choices: output, resources: {
  runtime: process.version,
  elapsed_ms: Number(process.hrtime.bigint() - started) / 1e6,
  cpu_user_ms: cpu.user / 1000,
  cpu_system_ms: cpu.system / 1000,
  peak_sampled_rss_bytes: peakRss,
  peak_sampled_rss_mib: peakRss / (1024 * 1024),
  workers: 1,
} }));
