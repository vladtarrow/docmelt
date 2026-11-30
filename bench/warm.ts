// In-process timing for docmelt: load once, convert once to warm up, then
// time N conversions. Prints JSON. Used by bench/bench.py.
//   bun bench/warm.ts <file> [runs]

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { convertBytes } from "../src/convert";

const file = process.argv[2]!;
const runs = Number(process.argv[3] ?? 5);
const bytes = new Uint8Array(readFileSync(file));
await convertBytes(bytes, { source: basename(file) });
const times: number[] = [];
for (let i = 0; i < runs; i++) {
  const t0 = performance.now();
  await convertBytes(bytes, { source: basename(file) });
  times.push(performance.now() - t0);
}
times.sort((a, b) => a - b);
console.log(JSON.stringify({ median_ms: times[Math.floor(times.length / 2)], min_ms: times[0], runs }));
