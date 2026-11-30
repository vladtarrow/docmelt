// Parity check: docmelt vs markitdown on the golden corpus.
//
//   bun bench/parity.ts            print the table, fail if parity regresses
//   bun bench/parity.ts --write    also write bench/results/parity.{json,md}
//
// Two measures per file:
//   identical   docmelt's Markdown equals markitdown's byte for byte
//               (ignoring trailing whitespace at the very end)
//   similarity  2*LCS / (|a| + |b|) over normalized word sequences: NFKC,
//               lower case, anything that is not a letter or digit dropped.
//               Markdown syntax, escaping and whitespace therefore do not
//               count, the words and their order do.
//   same words  both outputs contain exactly the same words, in any order
//               (tells a reordering apart from missing or extra text)
// References come from bench/run_markitdown.py and live in corpus/markitdown/.

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { convertBytes } from "../src/convert";

const ROOT = join(import.meta.dir, "..");
const FILES = join(ROOT, "corpus", "files");
const REFS = join(ROOT, "corpus", "markitdown");
const RESULTS = join(ROOT, "bench", "results");

/** Minimum similarity per file, and for the corpus average, before CI fails. */
const MIN_FILE = 0.85;
const MIN_AVERAGE = 0.97;

export function tokens(md: string): string[] {
  return md
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean);
}

export function similarity(a: string[], b: string[]): number {
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length) return 0;
  let prev = new Int32Array(b.length + 1);
  let cur = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!);
    }
    [prev, cur] = [cur, prev];
  }
  return (2 * prev[b.length]!) / (a.length + b.length);
}

function walk(d: string): string[] {
  return readdirSync(d)
    .sort()
    .flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

export function sameWords(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort();
  const y = [...b].sort();
  return x.every((t, i) => t === y[i]);
}

export interface FileResult {
  file: string;
  group: string;
  status: "compared" | "no-reference";
  identical: boolean;
  similarity: number | null;
  sameWords: boolean | null;
  note?: string;
}

const NOTES: Record<string, string> = {
  image: "markitdown needs exiftool for image metadata and printed nothing; docmelt reads it natively",
};

export async function runParity(): Promise<FileResult[]> {
  const meta = JSON.parse(readFileSync(join(REFS, "_meta.json"), "utf8")) as { status: Record<string, string> };
  const results: FileResult[] = [];
  const cwd = process.cwd();
  process.chdir(FILES);
  try {
    for (const path of walk(FILES)) {
      const rel = relative(FILES, path).split(sep).join("/");
      const group = rel.split("/")[0]!;
      const out = await convertBytes(new Uint8Array(readFileSync(path)), { source: rel });
      const refPath = join(REFS, rel + ".md");
      const status = meta.status[rel] ?? "missing";
      if (status !== "ok" || !existsSync(refPath)) {
        results.push({ file: rel, group, status: "no-reference", identical: false, similarity: null, sameWords: null, note: NOTES[group] ?? `markitdown: ${status}` });
        continue;
      }
      const ref = readFileSync(refPath, "utf8");
      const identical = out.markdown.trimEnd() === ref.trimEnd();
      const a = tokens(ref);
      const b = tokens(out.markdown);
      results.push({ file: rel, group, status: "compared", identical, similarity: similarity(a, b), sameWords: sameWords(a, b) });
    }
  } finally {
    process.chdir(cwd);
  }
  return results;
}

const pct = (x: number) => (x * 100).toFixed(1) + "%";

export function summarize(results: FileResult[]) {
  const groups = new Map<string, FileResult[]>();
  for (const r of results) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  const compared = results.filter((r) => r.status === "compared");
  const avg = compared.reduce((s, r) => s + r.similarity!, 0) / (compared.length || 1);
  return { groups, compared, avg, identical: compared.filter((r) => r.identical).length };
}

export function markdownReport(results: FileResult[], versions: Record<string, string>): string {
  const { groups, compared, avg, identical } = summarize(results);
  const lines = [
    `Compared with markitdown ${versions.markitdown ?? "?"} on ${compared.length} of ${results.length} corpus files ` +
      `(the rest have no markitdown output). Identical output: ${identical}/${compared.length}. ` +
      `Mean text similarity: ${pct(avg)}.`,
    "",
    "| Format | Files | Identical | Mean similarity | Lowest |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const [g, rs] of groups) {
    const c = rs.filter((r) => r.status === "compared");
    if (!c.length) {
      lines.push(`| ${g} | ${rs.length} | n/a | n/a | n/a (${rs[0]!.note}) |`);
      continue;
    }
    const sims = c.map((r) => r.similarity!);
    lines.push(
      `| ${g} | ${rs.length} | ${c.filter((r) => r.identical).length}/${c.length} | ${pct(sims.reduce((a, b) => a + b, 0) / sims.length)} | ${pct(Math.min(...sims))} |`,
    );
  }
  lines.push("", "| File | Identical | Similarity | Same words |", "| --- | --- | --- | --- |");
  for (const r of results) {
    const c = r.status === "compared";
    lines.push(`| ${r.file} | ${c ? (r.identical ? "yes" : "no") : "n/a"} | ${c ? pct(r.similarity!) : "n/a"} | ${c ? (r.sameWords ? "yes" : "no") : "n/a"} |`);
  }
  return lines.join("\n") + "\n";
}

if (import.meta.main) {
  const results = await runParity();
  const meta = JSON.parse(readFileSync(join(REFS, "_meta.json"), "utf8")) as { versions: Record<string, string> };
  const report = markdownReport(results, meta.versions);
  process.stdout.write(report);
  if (process.argv.includes("--write")) {
    mkdirSync(RESULTS, { recursive: true });
    const { avg, identical, compared } = summarize(results);
    writeFileSync(
      join(RESULTS, "parity.json"),
      JSON.stringify({ reference: meta.versions, mean_similarity: avg, identical, compared: compared.length, files: results }, null, 2) + "\n",
    );
    writeFileSync(join(RESULTS, "parity.md"), report);
    mkdirSync(dirname(join(RESULTS, "x")), { recursive: true });
  }
  const { compared, avg } = summarize(results);
  const low = compared.filter((r) => r.similarity! < MIN_FILE);
  if (low.length || avg < MIN_AVERAGE) {
    process.stderr.write(`parity check failed: average ${pct(avg)} (min ${pct(MIN_AVERAGE)}); below ${pct(MIN_FILE)}: ${low.map((r) => r.file).join(", ") || "none"}\n`);
    process.exit(1);
  }
}
