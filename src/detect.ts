// Decide which converter handles a file: content signatures for binary
// formats (an extension cannot turn a PDF into a DOCX), then the extension or
// MIME type for text formats, then a look at the text itself.

import type { Format } from "./types";
import { imageKind } from "./converters/image";
import { decodeText, looksLikeText } from "./util/text";
import { ZipArchive, isZip } from "./util/zip";

export const EXTENSIONS: Record<string, Format> = {
  ".docx": "docx", ".docm": "docx", ".dotx": "docx", ".dotm": "docx",
  ".pptx": "pptx", ".pptm": "pptx", ".ppsx": "pptx", ".ppsm": "pptx", ".potx": "pptx",
  ".xlsx": "xlsx", ".xlsm": "xlsx", ".xltx": "xlsx", ".xltm": "xlsx",
  ".pdf": "pdf",
  ".html": "html", ".htm": "html", ".xhtml": "html",
  ".csv": "csv", ".tsv": "tsv", ".tab": "tsv",
  ".json": "json", ".geojson": "json", ".jsonl": "jsonl", ".ndjson": "jsonl",
  ".xml": "xml", ".svg": "xml", ".rss": "rss", ".atom": "atom",
  ".epub": "epub",
  ".ipynb": "ipynb",
  ".zip": "zip",
  ".jpg": "image", ".jpeg": "image", ".png": "image", ".gif": "image", ".webp": "image", ".bmp": "image", ".tif": "image", ".tiff": "image",
  ".txt": "text", ".text": "text", ".log": "text",
  ".md": "markdown", ".markdown": "markdown",
};

const MIME: [RegExp, Format][] = [
  [/^application\/vnd\.openxmlformats-officedocument\.wordprocessingml/, "docx"],
  [/^application\/vnd\.openxmlformats-officedocument\.presentationml/, "pptx"],
  [/^application\/vnd\.openxmlformats-officedocument\.spreadsheetml/, "xlsx"],
  [/^application\/(x-)?pdf/, "pdf"],
  [/^(text\/html|application\/xhtml)/, "html"],
  [/^(text|application)\/csv/, "csv"],
  [/^text\/tab-separated-values/, "tsv"],
  [/^application\/(x-)?ndjson|^application\/jsonl/, "jsonl"],
  [/^application\/([a-z.+-]+\+)?json/, "json"],
  [/^application\/rss\+xml/, "rss"],
  [/^application\/atom\+xml/, "atom"],
  [/^(application|text)\/([a-z.+-]+\+)?xml/, "xml"],
  [/^application\/epub\+zip/, "epub"],
  [/^application\/x-ipynb\+json/, "ipynb"],
  [/^application\/(x-)?zip/, "zip"],
  [/^image\//, "image"],
  [/^text\/markdown/, "markdown"],
  [/^text\//, "text"],
];

export function formatFromExtension(ext: string | undefined): Format | undefined {
  if (!ext) return undefined;
  const e = (ext.startsWith(".") ? ext : "." + ext).toLowerCase();
  return EXTENSIONS[e];
}

export function formatFromMime(mime: string | undefined): Format | undefined {
  if (!mime) return undefined;
  const m = mime.toLowerCase().split(";")[0]!.trim();
  for (const [re, f] of MIME) if (re.test(m)) return f;
  return undefined;
}

export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i).toLowerCase() : "";
}

const BINARY: Set<Format> = new Set(["docx", "pptx", "xlsx", "pdf", "epub", "zip", "image"]);

function sniffZip(bytes: Uint8Array): Format {
  try {
    const z = new ZipArchive(bytes);
    if (z.has("word/document.xml")) return "docx";
    if (z.has("ppt/presentation.xml")) return "pptx";
    if (z.has("xl/workbook.xml")) return "xlsx";
    if (z.has("META-INF/container.xml")) {
      const mt = z.find("mimetype");
      if (!mt || new TextDecoder().decode(z.read(mt)).trim() === "application/epub+zip") return "epub";
    }
  } catch {
    // fall through: treat as a plain archive and let the ZIP converter report errors
  }
  return "zip";
}

function sniffText(bytes: Uint8Array): Format {
  const head = decodeText(bytes.subarray(0, 65536)).text.replace(/^﻿/, "").trimStart();
  if (head.startsWith("{") || head.startsWith("[")) {
    const full = decodeText(bytes).text.replace(/^﻿/, "");
    try {
      const v = JSON.parse(full);
      if (v && typeof v === "object" && !Array.isArray(v) && "nbformat" in v && "cells" in v) return "ipynb";
      return "json";
    } catch {
      const lines = full.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length > 1 && lines.every((l) => /^\s*[{[]/.test(l))) {
        try {
          lines.slice(0, 50).forEach((l) => JSON.parse(l));
          return "jsonl";
        } catch {
          return "text";
        }
      }
      return "text";
    }
  }
  if (head.startsWith("<")) {
    const lower = head.slice(0, 4096).toLowerCase();
    if (/<!doctype html|<html[\s>]|<head[\s>]|<body[\s>]/.test(lower)) return "html";
    if (/^<\?xml|^<[a-z_][\w.:-]*[\s>/]/.test(lower)) {
      if (/<rss[\s>]/.test(lower)) return "rss";
      if (/<feed[\s>]/.test(lower)) return "atom";
      if (/<html[\s>]/.test(lower)) return "html";
      return "xml";
    }
    if (/<(p|div|table|h[1-6]|ul|ol|span|a)[\s>]/.test(lower)) return "html";
  }
  return "text";
}

/** Content-based detection; null when the bytes are binary and unknown. */
export function sniff(bytes: Uint8Array): Format | null {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  if (head.includes("%PDF-")) return "pdf";
  if (isZip(bytes)) return sniffZip(bytes);
  if (imageKind(bytes)) return "image";
  if (looksLikeText(bytes)) return sniffText(bytes);
  return null;
}

export interface DetectInput {
  bytes: Uint8Array;
  /** Explicit hint from the user (-x/--extension); wins over sniffing. */
  forcedExtension?: string;
  /** Extension from the file name or URL path. */
  extension?: string;
  mimeType?: string;
}

export function detect(input: DetectInput): Format | null {
  const forced = formatFromExtension(input.forcedExtension);
  if (forced) return forced;
  const hinted = formatFromExtension(input.extension) ?? formatFromMime(input.mimeType);
  const sniffed = sniff(input.bytes);
  if (sniffed && BINARY.has(sniffed)) {
    // A ZIP-based document named .zip stays an archive; otherwise trust the bytes.
    if (hinted === "zip" && sniffed !== "zip") return "zip";
    return sniffed;
  }
  if (hinted && !BINARY.has(hinted)) {
    if (hinted === "xml" && (sniffed === "rss" || sniffed === "atom" || sniffed === "html")) return sniffed;
    if (hinted === "json" && sniffed === "ipynb") return "ipynb";
    return hinted;
  }
  if (hinted && BINARY.has(hinted) && sniffed === null) return hinted; // let the converter report the damage
  return sniffed;
}
