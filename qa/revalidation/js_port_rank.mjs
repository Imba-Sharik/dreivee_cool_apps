import { currentPolicy } from "../backtesting/runner.mjs";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const events = JSON.parse(input);
const output = events.map(event => currentPolicy(event.candidates, {}).map(row => ({
  id: row.id,
  hourly: row.hourly,
  price: row.price,
})));
process.stdout.write(JSON.stringify(output));
