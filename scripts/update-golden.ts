// Regenerate corpus/expected/: docmelt's own output for every corpus file.
// test/golden.test.ts compares against these snapshots, so review the diff
// (git diff corpus/expected) before committing a change here.

import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { convertBytes } from "../src/convert";

const ROOT = join(import.meta.dir, "..");
const FILES = join(ROOT, "corpus", "files");
const OUT = join(ROOT, "corpus", "expected");

function walk(d: string): string[] {
  return readdirSync(d)
    .sort()
    .flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

rmSync(OUT, { recursive: true, force: true });
process.chdir(FILES);
let n = 0;
for (const path of walk(FILES)) {
  const rel = relative(FILES, path).split(sep).join("/");
  const r = await convertBytes(new Uint8Array(readFileSync(path)), { source: rel });
  const target = join(OUT, rel + ".md");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, r.markdown);
  n++;
}
console.log(`wrote ${n} snapshots to corpus/expected/`);
