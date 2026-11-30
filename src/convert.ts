// Library entry point: bytes in, Markdown out.

// Converters are loaded on first use so that, say, a CSV conversion never pays
// for loading mammoth or pdf.js.
import { convertCsv } from "./converters/csv";
import { convertImage } from "./converters/image";
import { convertIpynb } from "./converters/ipynb";
import { convertCode, convertText } from "./converters/text";
import { detect, extensionOf, formatFromExtension } from "./detect";
import { htmlToMarkdown, parseHtml, convertNode, findAllElements, bsString } from "./html2md";
import { decodeText, normalizeOutput, stripPy } from "./util/text";
import { ZipArchive, zipLimits } from "./util/zip";
import {
  ConversionError,
  UnsupportedFormatError,
  type ConvertOptions,
  type ConvertResult,
  type ConverterOutput,
  type Format,
} from "./types";

export * from "./types";

/** Character set declared in an HTML <meta> tag, if any. */
function htmlCharset(bytes: Uint8Array): string | undefined {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  const m = /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_.:-]+)/i.exec(head);
  const cs = m?.[1]?.toLowerCase();
  if (!cs || cs === "utf-8" || cs === "utf8") return undefined;
  return cs;
}

function decodeHtml(bytes: Uint8Array, opts: ConvertOptions): string {
  const declared = opts.charset ?? htmlCharset(bytes);
  try {
    return decodeText(bytes, declared).text;
  } catch {
    return decodeText(bytes).text;
  }
}

function isWikipedia(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return /(^|\.)wikipedia\.org$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** markitdown's WikipediaConverter: only the article body, titled. */
function wikipediaToMarkdown(html: string, opts: ConvertOptions): ConverterOutput {
  const doc = parseHtml(html);
  for (const el of findAllElements(doc, new Set(["script", "style"]))) {
    const parent = el.parent;
    if (parent && "children" in parent) parent.children.splice(parent.children.indexOf(el), 1);
  }
  const all = findAllElements(doc, new Set(["div", "span", "h1", "title"]));
  const body = all.find((e) => e.name === "div" && e.attribs.id === "mw-content-text");
  const titleEl =
    all.find((e) => e.name === "span" && (e.attribs.class ?? "").split(/\s+/).includes("mw-page-title-main")) ??
    all.find((e) => e.name === "h1" && e.attribs.id === "firstHeading");
  const docTitle = all.find((e) => e.name === "title");
  let title = docTitle ? bsString(docTitle) : null;
  if (!body) return { markdown: convertNode(doc, { keepDataUris: opts.keepDataUris }), title };
  if (titleEl) {
    const text = (function collect(n: { children?: unknown[]; type?: string; data?: string }): string {
      if (n.type === "text") return n.data ?? "";
      return ((n.children as { type?: string }[]) ?? []).map((c) => collect(c as never)).join("");
    })(titleEl as never);
    title = text.trim() || null;
  }
  const md = (title ? `# ${title}\n\n` : "") + convertNode(body, { keepDataUris: opts.keepDataUris });
  return { markdown: md, title };
}

async function convertZip(bytes: Uint8Array, opts: ConvertOptions): Promise<ConverterOutput> {
  const depth = opts.depth ?? 0;
  const maxDepth = opts.maxZipDepth ?? 4;
  if (depth >= maxDepth) throw new ConversionError(`archives nested deeper than ${maxDepth} levels`);
  const zip = new ZipArchive(bytes, zipLimits(opts.zipBudget));
  const label = opts.source ?? "(unknown)";
  let md = `Content from the zip file \`${label}\`:\n\n`;
  const warnings: string[] = [];
  for (const entry of zip.entries) {
    if (entry.isDirectory) continue;
    let data: Uint8Array;
    try {
      data = zip.read(entry);
    } catch (err) {
      warnings.push(`${entry.name}: skipped: ${(err as Error).message}`);
      continue;
    }
    const base = entry.name.split("/").pop() ?? entry.name;
    try {
      const r = await convertBytes(data, {
        ...opts,
        source: base,
        url: undefined,
        extension: undefined,
        mimeType: undefined,
        charset: undefined,
        depth: depth + 1,
        fileName: entry.name,
      } as ConvertOptions & { fileName: string });
      md += `## File: ${entry.name}\n\n${r.markdown}\n\n`;
      warnings.push(...r.warnings.map((w) => `${entry.name}: ${w}`));
    } catch (err) {
      if (!(err instanceof UnsupportedFormatError)) warnings.push(`${entry.name}: ${(err as Error).message}`);
    }
  }
  return { markdown: stripPy(md), title: null, warnings };
}

async function run(format: Format, bytes: Uint8Array, opts: ConvertOptions): Promise<ConverterOutput> {
  switch (format) {
    case "docx":
      return (await import("./converters/docx")).convertDocx(bytes, opts);
    case "pptx":
      return (await import("./converters/pptx")).convertPptx(bytes, opts);
    case "xlsx":
      return (await import("./converters/xlsx")).convertXlsx(bytes, opts);
    case "pdf":
      return (await import("./converters/pdf")).convertPdf(bytes, opts);
    case "html": {
      const html = decodeHtml(bytes, opts);
      if (isWikipedia(opts.url)) return wikipediaToMarkdown(html, opts);
      return htmlToMarkdown(html, { keepDataUris: opts.keepDataUris });
    }
    case "csv":
      return convertCsv(bytes, opts, ",");
    case "tsv":
      return convertCsv(bytes, opts, "\t");
    case "json":
      return convertCode(bytes, opts, "json");
    case "jsonl":
      return convertCode(bytes, opts, "jsonl");
    case "xml":
    case "rss":
    case "atom": {
      const xml = decodeText(bytes, opts.charset).text.replace(/^﻿/, "");
      const feed = await import("./converters/feed");
      const kind = feed.feedKind(xml);
      if (kind) return feed.convertFeed(xml, kind, opts);
      return convertCode(bytes, opts, "xml");
    }
    case "epub":
      return (await import("./converters/epub")).convertEpub(bytes, opts);
    case "ipynb":
      return convertIpynb(bytes, opts);
    case "zip":
      return convertZip(bytes, opts);
    case "image":
      return convertImage(bytes, opts);
    case "text":
    case "markdown":
      return convertText(bytes, opts);
  }
}

/** Convert raw bytes. `opts.source` (a file name or URL) helps pick the format. */
export async function convertBytes(bytes: Uint8Array, opts: ConvertOptions = {}): Promise<ConvertResult> {
  opts = { ...opts, zipBudget: opts.zipBudget ?? { inflated: 0 } };
  const name = (opts as { fileName?: string }).fileName ?? opts.source ?? "";
  let urlPathExt = "";
  if (opts.url) {
    try {
      urlPathExt = extensionOf(decodeURIComponent(new URL(opts.url).pathname));
    } catch {
      urlPathExt = "";
    }
  }
  const format = detect({
    bytes,
    forcedExtension: opts.extension,
    extension: (name && !/^https?:/i.test(name) ? extensionOf(name) : "") || urlPathExt || undefined,
    mimeType: opts.mimeType,
  });
  if (!format) {
    const ext = extensionOf(name);
    throw new UnsupportedFormatError(`unsupported file type${ext ? ` (${ext})` : ""}; run "docmelt --formats" for the list`);
  }
  let out: ConverterOutput;
  try {
    out = await run(format, bytes, opts);
  } catch (err) {
    if (err instanceof UnsupportedFormatError || err instanceof ConversionError) throw err;
    throw new ConversionError(`${format}: ${(err as Error).message ?? String(err)}`);
  }
  return {
    markdown: normalizeOutput(out.markdown),
    title: out.title ?? null,
    format,
    warnings: out.warnings ?? [],
  };
}

export { formatFromExtension, detect };
