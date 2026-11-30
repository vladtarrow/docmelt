// RSS 2.0 and Atom feeds -> Markdown, following the output layout of
// markitdown's RssConverter (MIT License, Copyright (c) Microsoft
// Corporation): "# feed title", description, then "## item" sections with
// "Published on:" / "Updated on:" lines and the item HTML converted.

import { findAllElements, htmlFragmentToMarkdown, parseHtml, convertNode } from "../html2md";
import { resolveUrl } from "../util/url";
import { child, childrenNamed, elements, localName, parseXml, rootElement, type AnyNode, type Element } from "../util/xml";
import type { ConvertOptions, ConverterOutput } from "../types";

const ATOM_NS = "http://www.w3.org/2005/Atom";
const BREAKS = new Set(["address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "table", "td", "th", "tr", "ul"]);

export type FeedKind = "rss" | "atom";

export function feedKind(xml: string): FeedKind | null {
  try {
    const root = rootElement(parseXml(xml));
    if (!root) return null;
    if (root.name === "rss") return "rss";
    if (localName(root.name) === "feed") {
      const ns = root.attribs.xmlns;
      if ((ns === undefined || ns === ATOM_NS) && childrenNamed(root, "entry").length) return "atom";
    }
  } catch {
    return null;
  }
  return null;
}

/** Text of a field: text and CDATA children, element children flattened. */
function rawText(n: AnyNode): string {
  if (n.type === "text") return n.data;
  if (n.type === "cdata") return n.children.map(rawText).join("");
  if ("children" in n) {
    const inner = (n.children as AnyNode[]).map(rawText).join("");
    if (n.type === "tag" && BREAKS.has(localName((n as Element).name).toLowerCase())) return "\n" + inner + "\n";
    return inner;
  }
  return "";
}

/** Serialize child nodes back to markup (for inline XHTML content). */
function outerXml(n: AnyNode): string {
  if (n.type === "text") return n.data.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (n.type === "cdata") return n.children.map(rawText).join("").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  if (n.type === "tag") {
    const el = n as Element;
    const name = localName(el.name);
    const attrs = Object.entries(el.attribs)
      .filter(([k]) => k !== "xmlns" && !k.startsWith("xmlns:"))
      .map(([k, v]) => ` ${localName(k)}="${v.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`)
      .join("");
    return `<${name}${attrs}>${(el.children as AnyNode[]).map(outerXml).join("")}</${name}>`;
  }
  return "";
}

function flatten(value: string | null): string | null {
  if (value === null) return null;
  const parts = value
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.join(" ") || null;
}

/** HTML carried as escaped text or CDATA in a feed field. */
function htmlOf(el: Element): string {
  return (el.children as AnyNode[])
    .map((c) => (c.type === "text" || c.type === "cdata" ? rawText(c) : outerXml(c)))
    .join("");
}

function htmlToMd(html: string, base: string, opts: ConvertOptions): string {
  try {
    const doc = parseHtml(html);
    if (base) {
      for (const a of findAllElements(doc, new Set(["a"]))) if (a.attribs.href !== undefined) a.attribs.href = resolveUrl(base, a.attribs.href);
      for (const img of findAllElements(doc, new Set(["img"]))) {
        if (img.attribs.src) img.attribs.src = resolveUrl(base, img.attribs.src);
        if (img.attribs["data-src"]) img.attribs["data-src"] = resolveUrl(base, img.attribs["data-src"]);
      }
    }
    return convertNode(doc, { keepDataUris: opts.keepDataUris });
  } catch {
    return htmlFragmentToMarkdown(html, { keepDataUris: opts.keepDataUris });
  }
}

/** Atom text construct: [value, isMarkup] */
function atomContent(el: Element | undefined, allowMedia: boolean): [string | null, boolean] {
  if (!el) return [null, true];
  const type = (el.attribs.type ?? "text").trim().toLowerCase();
  if (type === "xhtml") {
    const div = elements(el).find((e) => localName(e.name) === "div");
    const inner = div ? (div.children as AnyNode[]).map(outerXml).join("") : (el.children as AnyNode[]).map(outerXml).join("");
    return [inner || null, true];
  }
  if (type === "html" || (allowMedia && /(^text\/html|\+xml$|\/xml$)/.test(type))) return [htmlOf(el) || null, true];
  if (allowMedia && type.includes("/") && !type.startsWith("text/")) return [null, true];
  const text = rawText(el);
  const lines = text.split(/\r?\n/);
  let t = text;
  if (lines.length > 1) {
    const rest = lines.slice(1);
    const indents = rest.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length);
    const cut = indents.length ? Math.min(...indents) : 0;
    t = lines[0] + "\n" + rest.map((l) => l.slice(Math.min(cut, /^[ \t]*/.exec(l)![0].length))).join("\n");
  }
  return [t.trim() || null, false];
}

function atomFlat(el: Element | undefined): string | null {
  const [value, markup] = atomContent(el, false);
  if (value === null) return null;
  if (!markup) return flatten(value);
  const doc = parseHtml(value);
  return flatten(rawText(doc));
}

export async function convertFeed(xml: string, kind: FeedKind, opts: ConvertOptions): Promise<ConverterOutput> {
  const root = rootElement(parseXml(xml))!;
  const base = opts.url ?? "";
  let md = "";
  if (kind === "rss") {
    const channel = child(root, "channel");
    if (!channel) throw new Error("No channel found in RSS feed");
    const get = (el: Element, name: string) => {
      const c = elements(el).find((e) => e.name === name);
      return c ? rawText(c) || null : null;
    };
    const channelTitle = flatten(get(channel, "title"));
    const channelDesc = get(channel, "description");
    if (channelTitle) md += `# ${channelTitle}\n`;
    if (channelDesc) md += `${channelDesc}\n`;
    for (const item of childrenNamed(channel, "item")) {
      const title = flatten(get(item, "title"));
      const pubDate = flatten(get(item, "pubDate"));
      const descEl = elements(item).find((e) => e.name === "description");
      const contentEl = elements(item).find((e) => e.name === "content:encoded");
      if (title) md += `\n## ${title}\n`;
      if (pubDate) md += `Published on: ${pubDate}\n`;
      const body = [descEl, contentEl]
        .map((e) => (e ? htmlOf(e) : ""))
        .filter(Boolean)
        .map((h) => htmlToMd(h, base, opts))
        .filter(Boolean)
        .join("\n\n");
      if (body && md && !md.endsWith("\n")) md += "\n\n";
      md += body;
    }
    return { markdown: md, title: channelTitle };
  }
  const title = atomFlat(child(root, "title"));
  const subtitle = atomFlat(child(root, "subtitle"));
  if (title) md += `# ${title}\n`;
  if (subtitle) md += `${subtitle}\n`;
  for (const entry of childrenNamed(root, "entry")) {
    const entryTitle = atomFlat(child(entry, "title"));
    const updated = flatten(child(entry, "updated") ? rawText(child(entry, "updated")!) : null);
    const parts: string[] = [];
    for (const [name, media] of [["summary", false], ["content", true]] as const) {
      const [value, markup] = atomContent(child(entry, name), media);
      if (!value) continue;
      const rendered = markup ? htmlToMd(value, base, opts) : value;
      if (rendered) parts.push(rendered);
    }
    if (entryTitle) md += `\n## ${entryTitle}\n`;
    if (updated) md += `Updated on: ${updated}\n`;
    const body = parts.join("\n\n");
    if (body && md && !md.endsWith("\n")) md += "\n\n";
    md += body;
  }
  return { markdown: md, title };
}
