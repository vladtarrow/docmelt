// DOCX -> HTML with mammoth.js, then HTML -> Markdown. This mirrors
// markitdown's DocxConverter (which uses python-mammoth), including its
// pre-processing: double strikethrough becomes strikethrough, broken style
// definitions are repaired, and Office Math becomes LaTeX.

import mammoth from "mammoth";
import { zipSync, type Zippable } from "fflate";
import { htmlToMarkdown } from "../html2md";
import { MAX_INFLATED_BYTES, ZipArchive, zipLimits } from "../util/zip";
import { ommlToLatex } from "./omml";
import type { ConvertOptions, ConverterOutput } from "../types";

const STORY_PARTS = ["word/document.xml", "word/footnotes.xml", "word/endnotes.xml"];

function fixStyles(xml: string): string | null {
  let changed = false;
  const out = xml.replace(/<w:style\b([^>]*?)(\/>|>[\s\S]*?<\/w:style>)/g, (whole, attrs: string) => {
    if (!/\bw:styleId\s*=/.test(attrs)) {
      changed = true;
      return "";
    }
    if (!/\bw:type\s*=/.test(attrs)) {
      changed = true;
      return whole.replace("<w:style", '<w:style w:type="paragraph"');
    }
    return whole;
  });
  return changed ? out : null;
}

function fixDoubleStrike(xml: string): string | null {
  if (!xml.includes("dstrike")) return null;
  return xml.replace(/<(\/?)([A-Za-z0-9]+):dstrike\b/g, "<$1$2:strike");
}

/** Return a patched copy of the package when any part needs fixing, else null. */
function preprocess(bytes: Uint8Array, budget?: { inflated: number }): Uint8Array | null {
  const zip = new ZipArchive(bytes, zipLimits(budget));
  // mammoth unpacks the whole package with its own zip reader, so check the
  // declared sizes first (and the real ones of the parts read below).
  const remaining = MAX_INFLATED_BYTES - (budget?.inflated ?? 0);
  if (zip.declaredSize() > remaining) throw new Error("document expands beyond the size limit");
  const patched = new Map<string, Uint8Array>();
  const enc = new TextEncoder();
  for (const part of STORY_PARTS) {
    if (!zip.has(part)) continue;
    let xml = zip.readText(part);
    let changed = false;
    const s = fixDoubleStrike(xml);
    if (s !== null) {
      xml = s;
      changed = true;
    }
    if (xml.includes("oMath")) {
      const m = ommlToLatex(xml);
      if (m !== null) {
        xml = m;
        changed = true;
      }
    }
    if (changed) patched.set(zip.find(part)!.name, enc.encode(xml));
  }
  if (zip.has("word/styles.xml")) {
    let xml = zip.readText("word/styles.xml");
    const s = fixStyles(xml);
    if (s !== null) xml = s;
    const d = fixDoubleStrike(xml);
    if (s !== null || d !== null) patched.set(zip.find("word/styles.xml")!.name, enc.encode(d ?? xml));
  }
  if (patched.size === 0) return null;
  const files: Zippable = {};
  for (const e of zip.entries) {
    if (e.isDirectory) continue;
    files[e.name] = [patched.get(e.name) ?? zip.read(e), { level: 0 }];
  }
  return zipSync(files);
}

export async function convertDocx(bytes: Uint8Array, opts: ConvertOptions): Promise<ConverterOutput> {
  const input = preprocess(bytes, opts.zipBudget) ?? bytes;
  // Charge mammoth's own inflation against the shared budget too.
  if (opts.zipBudget) opts.zipBudget.inflated += new ZipArchive(bytes).declaredSize();
  const buffer = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const result = await mammoth.convertToHtml({ buffer }, { styleMap: ["u => u"] });
  const { markdown } = htmlToMarkdown(result.value, { keepDataUris: opts.keepDataUris });
  return { markdown, title: null };
}
