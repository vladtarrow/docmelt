// Parity with markitdown must not regress. References are the committed
// corpus/markitdown/*.md files, so this runs without Python.

import { expect, test } from "bun:test";
import { runParity, sameWords, similarity, summarize, tokens } from "../bench/parity";

test("similarity measure", () => {
  expect(similarity(tokens("a b c"), tokens("a b c"))).toBe(1);
  expect(similarity(tokens("**A** b"), tokens("a  B"))).toBe(1);
  expect(similarity(tokens("a b c d"), tokens("a c"))).toBeCloseTo(4 / 6);
  expect(sameWords(tokens("x y z"), tokens("z y x"))).toBe(true);
});

test("parity with markitdown stays high", async () => {
  const results = await runParity();
  const { compared, avg, identical } = summarize(results);
  expect(compared.length).toBeGreaterThanOrEqual(20);
  expect(avg).toBeGreaterThanOrEqual(0.97);
  expect(identical).toBeGreaterThanOrEqual(12);
  for (const r of compared) expect(r.similarity!).toBeGreaterThanOrEqual(0.85);
}, 60_000);
