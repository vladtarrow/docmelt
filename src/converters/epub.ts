// EPUB -> Markdown, following markitdown's EpubConverter (MIT License,
// Copyright (c) Microsoft Corporation): Dublin Core metadata as bold
// "**Key:** value" lines, then every spine document converted as HTML.

import { htmlToMarkdown } from "../html2md";
import { decodeText, stripPy } from "../util/text";
import { ZipArchive, zipLimits } from "../util/zip";
import { attr, descendants, localName, parseXml, textContent, type Element } from "../util/xml";
import type { ConvertOptions, ConverterOutput } from "../types";

function normpath(p: string): string {
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function unquote(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export async function convertEpub(bytes: Uint8Array, opts: ConvertOptions): Promise<ConverterOutput> {
  const zip = new ZipArchive(bytes, zipLimits(opts.zipBudget));
  const container = parseXml(zip.readText("META-INF/container.xml"));
  const rootfile = descendants(container, "rootfile")[0];
  const opfPath = attr(rootfile, "full-path");
  if (!opfPath) throw new Error("EPUB has no rootfile in META-INF/container.xml");
  const opf = parseXml(zip.readText(opfPath));

  // minidom's getElementsByTagName("dc:title") matches the qualified name.
  const all = (q: string): Element[] => {
    const exact = descendants(opf, localName(q)).filter((e) => e.name === q);
    return exact.length ? exact : descendants(opf, localName(q)).filter((e) => e.name.includes(":"));
  };
  const texts = (q: string) => all(q).map((e) => stripPy(textContent(e))).filter(Boolean);
  const first = (q: string) => texts(q)[0] ?? null;
  const metadata: [string, string | string[] | null][] = [
    ["title", first("dc:title")],
    ["authors", texts("dc:creator")],
    ["language", first("dc:language")],
    ["publisher", first("dc:publisher")],
    ["date", first("dc:date")],
    ["description", first("dc:description")],
    ["identifier", first("dc:identifier")],
  ];

  const manifest = new Map<string, string>();
  for (const item of descendants(opf, "item")) {
    const id = attr(item, "id");
    if (id !== undefined) manifest.set(id, attr(item, "href") ?? "");
  }
  const spineIds = descendants(opf, "itemref").map((i) => attr(i, "idref") ?? "");
  const base = opfPath.split("/").slice(0, -1).join("/");
  const names = new Set(zip.entries.map((e) => e.name));
  const resolve = (href: string): string => {
    const candidates: string[] = [];
    for (const c of [unquote(href), href]) {
      const r = normpath(base ? `${base}/${c}` : c);
      if (!candidates.includes(r)) candidates.push(r);
    }
    return candidates.find((c) => names.has(c)) ?? candidates[0]!;
  };

  const parts: string[] = [];
  for (const id of spineIds) {
    if (!manifest.has(id)) continue;
    const file = resolve(manifest.get(id)!);
    if (!names.has(file)) continue;
    const html = decodeText(zip.read(file)).text;
    parts.push(stripPy(htmlToMarkdown(html, { keepDataUris: opts.keepDataUris }).markdown));
  }
  const meta = metadata
    .map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : v] as const)
    .filter(([, v]) => !!v)
    .map(([k, v]) => `**${k[0]!.toUpperCase()}${k.slice(1)}:** ${v}`);
  parts.unshift(meta.join("\n"));
  return { markdown: parts.join("\n\n"), title: (metadata[0]![1] as string | null) ?? null };
}
