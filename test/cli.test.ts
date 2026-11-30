// End-to-end tests of the command line. Set DOCMELT_BIN to test a compiled
// executable instead of the TypeScript source.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Each test starts real processes; allow for slow or busy machines.
setDefaultTimeout(60_000);

const ROOT = resolve(import.meta.dir, "..");
const CORPUS = join(ROOT, "corpus", "files");
const BIN = process.env.DOCMELT_BIN;
const cmd = (args: string[]) => (BIN ? [resolve(BIN), ...args] : [process.execPath, join(ROOT, "src", "cli.ts"), ...args]);

function run(args: string[], stdin?: Uint8Array, cwd = ROOT) {
  const p = Bun.spawnSync(cmd(args), { cwd, stdin: stdin ?? "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

const tmp = mkdtempSync(join(tmpdir(), "docmelt-cli-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("cli", () => {
  test("--version and --help", () => {
    expect(run(["--version"]).out).toMatch(/^docmelt \d+\.\d+\.\d+/);
    const help = run(["--help"]);
    expect(help.code).toBe(0);
    expect(help.out).toContain("docmelt mcp");
  });

  test("converts a file to stdout, matching the golden snapshot", () => {
    const r = run([join(CORPUS, "docx", "report.docx")]);
    expect(r.code).toBe(0);
    expect(r.out).toBe(readFileSync(join(ROOT, "corpus", "expected", "docx", "report.docx.md"), "utf8") + "\n");
  });

  test("-o writes a file", () => {
    const out = join(tmp, "deck.md");
    const r = run([join(CORPUS, "pptx", "deck.pptx"), "-o", out]);
    expect(r.code).toBe(0);
    expect(readFileSync(out, "utf8")).toContain("<!-- Slide number: 1 -->");
  });

  test("stdin with an extension hint", () => {
    const r = run(["-x", "xlsx"], new Uint8Array(readFileSync(join(CORPUS, "xlsx", "sales.xlsx"))));
    expect(r.code).toBe(0);
    expect(r.out.startsWith("## Sales\n")).toBe(true);
  });

  test("--json output", () => {
    const r = run([join(CORPUS, "epub", "tale.epub"), "--json"]);
    const j = JSON.parse(r.out);
    expect(j.format).toBe("epub");
    expect(j.title).toBe("The Converter's Tale");
  });

  test("a folder converts into an output folder; same-stem files keep their extension", () => {
    const src = join(tmp, "inbox");
    mkdirSync(join(src, "sub"), { recursive: true });
    copyFileSync(join(CORPUS, "docx", "letter.docx"), join(src, "notes.docx"));
    copyFileSync(join(CORPUS, "pdf", "paper.pdf"), join(src, "notes.pdf"));
    copyFileSync(join(CORPUS, "csv", "people.csv"), join(src, "sub", "people.csv"));
    writeFileSync(join(src, "already.md"), "# skip me\n");
    const out = join(tmp, "converted");
    const r = run([src, "-o", out, "-q"]);
    expect(r.code).toBe(0);
    expect(existsSync(join(out, "notes.docx.md"))).toBe(true);
    expect(existsSync(join(out, "notes.pdf.md"))).toBe(true);
    expect(existsSync(join(out, "sub", "people.md"))).toBe(true);
    expect(existsSync(join(out, "already.md"))).toBe(false);
  });

  test("a folder without -o prints every file with a header", () => {
    const r = run([join(CORPUS, "csv")]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("## File: metrics.tsv");
    expect(r.out).toContain("## File: people.csv");
  });

  test("errors: missing file 1, bad option 2, markitdown cloud flags explained", () => {
    expect(run([join(tmp, "missing.docx")]).code).toBe(1);
    expect(run(["--nope"]).code).toBe(2);
    const docintel = run(["-d", "x.pdf"]);
    expect(docintel.code).toBe(2);
    expect(docintel.err).toContain("does not support");
  });
});

describe("cli review fixes", () => {
  test("mcp --root without a folder is a usage error", () => {
    expect(run(["mcp", "--root"]).code).toBe(2);
    expect(run(["mcp", "--root", "--no-fetch"]).code).toBe(2);
    expect(run(["mcp", "--root", join(tmp, "does-not-exist")]).code).toBe(2);
  });
  test("same relative names from two inputs get distinct outputs", () => {
    const d1 = join(tmp, "d1");
    const d2 = join(tmp, "d2");
    mkdirSync(d1, { recursive: true });
    mkdirSync(d2, { recursive: true });
    writeFileSync(join(d1, "x.csv"), "a\n1\n");
    writeFileSync(join(d2, "x.csv"), "b\n2\n");
    const out = join(tmp, "dup-out");
    expect(run([d1, d2, "-o", out, "-q"]).code).toBe(0);
    expect(readFileSync(join(out, "x.csv.md"), "utf8")).toContain("| a |");
    expect(readFileSync(join(out, "x.csv.2.md"), "utf8")).toContain("| b |");
  });
});
