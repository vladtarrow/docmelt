// Every corpus file converts to exactly the committed snapshot in
// corpus/expected/. Regenerate with `bun scripts/update-golden.ts` and review
// the diff when a change is intended.

import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { convertBytes } from "../src/convert";

const ROOT = join(import.meta.dir, "..");
const FILES = join(ROOT, "corpus", "files");
const EXPECTED = join(ROOT, "corpus", "expected");

function walk(d: string): string[] {
  return readdirSync(d)
    .sort()
    .flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

describe("golden corpus", () => {
  const files = walk(FILES);
  test("corpus is present", () => {
    expect(files.length).toBeGreaterThanOrEqual(25);
  });
  for (const path of files) {
    const rel = relative(FILES, path).split(sep).join("/");
    test(rel, async () => {
      const cwd = process.cwd();
      process.chdir(FILES);
      try {
        const r = await convertBytes(new Uint8Array(readFileSync(path)), { source: rel });
        expect(r.markdown).toBe(readFileSync(join(EXPECTED, rel + ".md"), "utf8"));
      } finally {
        process.chdir(cwd);
      }
    });
  }
});
