#!/usr/bin/env node
// docmelt command line: convert files, folders, URLs or stdin to Markdown,
// or run as an MCP server (`docmelt mcp`).

import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { convertBytes } from "./convert";
import { EXTENSIONS, extensionOf } from "./detect";
import { VERSION, describeError, isUrl, loadInput, readStdin } from "./io";
import { runMcpServer } from "./mcp";
import { UnsupportedFormatError, type ConvertOptions, type ConvertResult } from "./types";

const HELP = `docmelt ${VERSION} - convert documents to Markdown, no Python needed

Usage:
  docmelt <file|url|dir|-> [more inputs...] [options]
  docmelt mcp [--root <dir>] [--no-fetch]

Examples:
  docmelt report.docx                 print Markdown to stdout
  docmelt report.pdf -o report.md     write to a file
  docmelt ./inbox -o ./converted      convert a whole folder
  docmelt https://example.com/page    convert a web page
  cat deck.pptx | docmelt -x pptx     read from stdin

Options:
  -o, --output <path>     output file (one input) or folder (several inputs or a folder)
  -x, --extension <ext>   treat the input as this format, e.g. docx (useful for stdin)
  -m, --mime-type <type>  MIME type hint, e.g. text/csv
  -c, --charset <name>    character set of text input, e.g. windows-1251
      --keep-data-uris    keep embedded images as data: URIs instead of truncating them
      --json              print {source, format, title, markdown, warnings} as JSON
      --max-size <MB>     refuse inputs larger than this (downloads default to 256 MB)
  -q, --quiet             do not print warnings
      --formats           list supported formats
  -h, --help              show this help
  -v, --version           show the version

MCP server:
  docmelt mcp             serve the convert_to_markdown tool over stdio
      --root <dir>        only allow local files inside this folder (URLs are still allowed)
      --no-fetch          do not download URLs

Docs: https://github.com/vladtarrow/docmelt`;

const FORMATS = `Supported inputs:
  Word         .docx .docm .dotx
  PowerPoint   .pptx .pptm .ppsx .potx
  Excel        .xlsx .xlsm .xltx
  PDF          .pdf (text layer; no OCR)
  Web          .html .htm .xhtml, http(s) URLs
  Tables       .csv .tsv
  Data         .json .jsonl .ndjson .xml, RSS and Atom feeds
  E-books      .epub
  Notebooks    .ipynb
  Archives     .zip (every supported file inside, recursively)
  Images       .jpg .png .gif .webp .bmp .tiff (metadata only)
  Text         .txt .md (passed through)`;

class UsageError extends Error {}

interface Args {
  inputs: string[];
  output?: string;
  extension?: string;
  mimeType?: string;
  charset?: string;
  keepDataUris: boolean;
  json: boolean;
  quiet: boolean;
  maxBytes?: number;
}

const UNSUPPORTED_MARKITDOWN_FLAGS = new Set(["-d", "--use-docintel", "-e", "--endpoint", "-p", "--use-plugins", "--list-plugins"]);

function parseArgs(argv: string[]): Args {
  const a: Args = { inputs: [], keepDataUris: false, json: false, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i]!;
    let inlineValue: string | undefined;
    if (arg.startsWith("--") && arg.includes("=")) {
      inlineValue = arg.slice(arg.indexOf("=") + 1);
      arg = arg.slice(0, arg.indexOf("="));
    }
    const value = (): string => {
      if (inlineValue !== undefined) return inlineValue;
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${arg} needs a value`);
      return v;
    };
    if (arg === "-" || !arg.startsWith("-")) {
      a.inputs.push(arg);
      continue;
    }
    switch (arg) {
      case "-o":
      case "--output":
        a.output = value();
        break;
      case "-x":
      case "--extension":
        a.extension = value();
        break;
      case "-m":
      case "--mime-type":
        a.mimeType = value();
        break;
      case "-c":
      case "--charset":
        a.charset = value();
        break;
      case "--keep-data-uris":
        a.keepDataUris = true;
        break;
      case "--json":
        a.json = true;
        break;
      case "-q":
      case "--quiet":
        a.quiet = true;
        break;
      case "--max-size": {
        const mb = Number(value());
        if (!Number.isFinite(mb) || mb <= 0) throw new UsageError("--max-size needs a positive number of megabytes");
        a.maxBytes = Math.round(mb * 1024 * 1024);
        break;
      }
      case "--":
        a.inputs.push(...argv.slice(i + 1));
        i = argv.length;
        break;
      default:
        if (UNSUPPORTED_MARKITDOWN_FLAGS.has(arg)) {
          throw new UsageError(`${arg} is a markitdown option that docmelt does not support (no cloud services or plugins)`);
        }
        throw new UsageError(`unknown option ${arg}`);
    }
  }
  return a;
}

const SKIP_DIRS = new Set(["node_modules", "__pycache__"]);

/** Supported, non-Markdown files under a folder, sorted. */
async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) out.push(...(await walk(p)));
    } else if (e.isFile()) {
      const f = EXTENSIONS[extensionOf(e.name)];
      if (f && f !== "markdown" && f !== "text") out.push(p);
    }
  }
  return out;
}

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

interface Job {
  input: string;
  /** Label used in headers and messages. */
  label: string;
  /** Output path relative to the output folder (batch mode). */
  outRel: string;
}

function planOutputs(jobs: { input: string; rel: string }[]): Job[] {
  const stemPath = (rel: string) => {
    const ext = extensionOf(rel);
    return (ext ? rel.slice(0, -ext.length) : rel) + ".md";
  };
  const count = new Map<string, number>();
  for (const j of jobs) {
    const k = stemPath(j.rel).toLowerCase();
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const used = new Set<string>();
  return jobs.map((j) => {
    let outRel = count.get(stemPath(j.rel).toLowerCase())! > 1 ? j.rel + ".md" : stemPath(j.rel);
    // Same relative name from different inputs (d1/x.csv, d2/x.csv): number them.
    for (let n = 2; used.has(outRel.toLowerCase()); n++) outRel = outRel.replace(/(\.\d+)?\.md$/, `.${n}.md`);
    used.add(outRel.toLowerCase());
    return { input: j.input, label: toPosix(j.rel), outRel };
  });
}

function printWarnings(r: ConvertResult, label: string, quiet: boolean) {
  if (quiet) return;
  for (const w of r.warnings) process.stderr.write(`docmelt: warning: ${label}: ${w}\n`);
}

async function convertOne(spec: string, args: Args, stdinBytes?: Uint8Array): Promise<ConvertResult & { source: string }> {
  const loaded =
    stdinBytes !== undefined
      ? { bytes: stdinBytes, source: "stdin" as string, url: undefined as string | undefined, mimeType: undefined as string | undefined, charset: undefined as string | undefined }
      : await loadInput(spec, { maxBytes: args.maxBytes, allowFetch: true });
  if (args.maxBytes !== undefined && loaded.bytes.length > args.maxBytes) {
    throw new Error(`input is larger than the ${Math.round(args.maxBytes / 1048576)} MB limit`);
  }
  const opts: ConvertOptions = {
    extension: args.extension,
    mimeType: args.mimeType ?? loaded.mimeType,
    charset: args.charset ?? loaded.charset,
    keepDataUris: args.keepDataUris,
    source: loaded.source,
    url: loaded.url,
  };
  const r = await convertBytes(loaded.bytes, opts);
  return { ...r, source: loaded.source };
}

function writeStdout(text: string): Promise<void> {
  return new Promise((res, rej) => {
    process.stdout.write(text, (err) => (err ? rej(err) : res()));
  });
}

const describe = describeError;

async function main(argv: string[]): Promise<number> {
  if (argv[0] === "mcp") {
    const rest = argv.slice(1);
    let root: string | undefined;
    let allowFetch = true;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--root" || rest[i]?.startsWith("--root=")) {
        root = rest[i] === "--root" ? rest[++i] : rest[i]!.slice(7);
        if (!root || root.startsWith("-")) throw new UsageError("--root needs a folder");
      }
      else if (rest[i] === "--no-fetch") allowFetch = false;
      else if (rest[i] === "-h" || rest[i] === "--help") {
        process.stdout.write(HELP + "\n");
        return 0;
      } else throw new UsageError(`unknown mcp option ${rest[i]}`);
    }
    if (root !== undefined) {
      root = resolve(root);
      const st = await stat(root).catch(() => null);
      if (!st?.isDirectory()) throw new UsageError(`--root ${root} is not a folder`);
    }
    await runMcpServer({ root, allowFetch });
    return 0;
  }
  if (argv.includes("-h") || argv.includes("--help")) {
    process.stdout.write(HELP + "\n");
    return 0;
  }
  if (argv.includes("-v") || argv.includes("--version")) {
    process.stdout.write(`docmelt ${VERSION}\n`);
    return 0;
  }
  if (argv.includes("--formats")) {
    process.stdout.write(FORMATS + "\n");
    return 0;
  }
  const args = parseArgs(argv);
  if (args.inputs.length === 0) {
    if (process.stdin.isTTY) {
      process.stderr.write(HELP + "\n");
      return 2;
    }
    args.inputs.push("-");
  }

  // Expand folders; decide between single-output and batch mode.
  const jobs: { input: string; rel: string }[] = [];
  let batch = args.inputs.length > 1;
  for (const input of args.inputs) {
    if (input !== "-" && !isUrl(input) && !/^(data|file):/i.test(input)) {
      let st;
      try {
        st = await stat(input);
      } catch (err) {
        process.stderr.write(`docmelt: ${input}: ${describe(err)}\n`);
        return 1;
      }
      if (st.isDirectory()) {
        batch = true;
        const files = await walk(input);
        for (const f of files) jobs.push({ input: f, rel: relative(input, f) });
        continue;
      }
    }
    let base = input === "-" ? "stdin" : isUrl(input) ? new URL(input).pathname.split("/").pop() || new URL(input).hostname : input.split(/[\\/]/).pop()!;
    // Names from URLs must be safe file names (":" would create an NTFS stream).
    if (isUrl(input)) base = base.replace(/[<>:"|?*\\/\x00-\x1f]/g, "_");
    jobs.push({ input, rel: base });
  }
  if (batch && args.inputs.includes("-")) throw new UsageError("stdin (-) cannot be combined with other inputs");

  const stdinBytes = args.inputs.includes("-") ? await readStdin() : undefined;

  if (!batch) {
    const job = jobs[0]!;
    let r;
    try {
      r = await convertOne(job.input, args, job.input === "-" ? stdinBytes : undefined);
    } catch (err) {
      process.stderr.write(`docmelt: ${job.input === "-" ? "stdin" : job.input}: ${describe(err)}\n`);
      return 1;
    }
    printWarnings(r, r.source, args.quiet);
    const text = args.json
      ? JSON.stringify({ source: r.source, format: r.format, title: r.title, markdown: r.markdown, warnings: r.warnings }) + "\n"
      : r.markdown + "\n";
    if (args.output) {
      await mkdir(dirname(resolve(args.output)), { recursive: true });
      await writeFile(args.output, text, "utf8");
    } else await writeStdout(text);
    return 0;
  }

  // Batch mode
  if (jobs.length === 0) {
    process.stderr.write("docmelt: no supported files found\n");
    return 1;
  }
  const planned = planOutputs(jobs);
  let failures = 0;
  if (args.output) {
    try {
      const st = await stat(args.output);
      if (!st.isDirectory()) throw new UsageError(`--output must be a folder when converting several files`);
    } catch (err) {
      if (err instanceof UsageError) throw err;
    }
  }
  const results: Record<string, unknown>[] = [];
  for (const job of planned) {
    try {
      const r = await convertOne(job.input, args);
      printWarnings(r, job.label, args.quiet);
      if (args.output) {
        const target = join(args.output, job.outRel);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, args.json ? JSON.stringify({ source: job.label, format: r.format, title: r.title, markdown: r.markdown, warnings: r.warnings }) + "\n" : r.markdown + "\n", "utf8");
        if (!args.quiet) process.stderr.write(`docmelt: ${job.label} -> ${toPosix(target)}\n`);
      } else if (args.json) {
        results.push({ source: job.label, format: r.format, title: r.title, markdown: r.markdown, warnings: r.warnings });
      } else {
        await writeStdout(`## File: ${job.label}\n\n${r.markdown}\n\n`);
      }
    } catch (err) {
      failures++;
      const kind = err instanceof UnsupportedFormatError ? "skipped" : "failed";
      process.stderr.write(`docmelt: ${job.label}: ${kind}: ${describe(err)}\n`);
    }
  }
  if (args.json && !args.output) await writeStdout(JSON.stringify(results) + "\n");
  return failures ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    if (err instanceof UsageError) {
      process.stderr.write(`docmelt: ${err.message}\nRun "docmelt --help" for usage.\n`);
      process.exitCode = 2;
    } else {
      process.stderr.write(`docmelt: ${describe(err)}\n`);
      process.exitCode = 1;
    }
  },
);
