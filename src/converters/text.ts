// Plain text, Markdown, JSON and generic XML.
// markitdown passes these through unchanged; docmelt does the same for text
// and Markdown, and wraps JSON, JSON Lines and XML in a fenced code block so
// they render as code instead of being read as Markdown.

import { decodeText, fence } from "../util/text";
import type { ConvertOptions, ConverterOutput } from "../types";

export async function convertText(bytes: Uint8Array, opts: ConvertOptions): Promise<ConverterOutput> {
  return { markdown: decodeText(bytes, opts.charset).text, title: null };
}

export async function convertCode(bytes: Uint8Array, opts: ConvertOptions, lang: string): Promise<ConverterOutput> {
  const text = decodeText(bytes, opts.charset).text.replace(/^﻿+/, "");
  return { markdown: fence(text, lang), title: null };
}
