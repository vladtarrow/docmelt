// HTML -> Markdown.
//
// This is a TypeScript port of python-markdownify 1.2.4
// (https://github.com/matthewwithanm/python-markdownify, MIT License,
// Copyright 2012-2018 Matthew Tretter) together with the _CustomMarkdownify
// subclass from microsoft/markitdown 0.1.9 (MIT License, Copyright (c)
// Microsoft Corporation). Both license notices are reproduced in
// THIRD_PARTY_NOTICES.md. Porting the algorithm, instead of using another
// HTML-to-Markdown library, is what keeps docmelt's output close to
// markitdown's for DOCX, XLSX, EPUB and HTML input.

import { parseDocument } from "htmlparser2";
import { removeElement } from "domutils";
import type { AnyNode, Document, Element } from "domhandler";
import { lstripChars, rstripChars, rstripPy, stripChars, stripPy } from "./util/text";
import { quotePathPreservingPercent, urlparse, urlunparse } from "./util/url";

export interface HtmlToMarkdownOptions {
  /** Keep data: URIs of images instead of truncating them to "data:...". */
  keepDataUris?: boolean;
}

export interface HtmlResult {
  markdown: string;
  title: string | null;
}

interface Flags {
  pre: boolean;
  inline: boolean;
  noformat: boolean;
  li: boolean;
}
const NO_FLAGS: Flags = { pre: false, inline: false, noformat: false, li: false };

const RE_NEWLINE_WS = /(?<![\t \r\n])[\t \r\n]*[\r\n][\t \r\n]*/g;
const RE_WS = /[\t ]+/g;
const RE_ALL_WS = /[\t \r\n]+/g;
const RE_HEADING = /^h(\d+)/;
const BLOCK = new Set([
  "p", "blockquote", "article", "div", "section", "ol", "ul", "li", "dl", "dt", "dd",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th",
]);
const BULLETS = "*+-";

function isEl(n: AnyNode | null | undefined): n is Element {
  return !!n && (n.type === "tag" || n.type === "script" || n.type === "style");
}

function nameOf(n: AnyNode | null | undefined): string | null {
  if (!n) return null;
  if (isEl(n)) return n.name;
  if (n.type === "root") return "[document]";
  return null;
}

function isHeading(name: string | null): boolean {
  return !!name && RE_HEADING.test(name);
}

function removeInside(n: AnyNode | null | undefined): boolean {
  const name = nameOf(n);
  if (!name) return false;
  return isHeading(name) || BLOCK.has(name);
}

function removeOutside(n: AnyNode | null | undefined): boolean {
  return removeInside(n) || nameOf(n) === "pre";
}

function nodeText(n: AnyNode): string {
  if (n.type === "text") return n.data;
  if (n.type === "cdata") return n.children.map(nodeText).join("");
  return "";
}

function isBlockContent(n: AnyNode | null): boolean {
  if (!n) return false;
  if (isEl(n)) return true;
  if (n.type === "text" || n.type === "cdata") return stripPy(nodeText(n)) !== "";
  return false;
}

function nextBlockContentSibling(el: AnyNode): AnyNode | null {
  let cur: AnyNode | null = el;
  while (cur) {
    cur = cur.next;
    if (isBlockContent(cur)) return cur;
  }
  return null;
}

function prevElementSibling(el: AnyNode | null): Element | null {
  let cur = el ? el.prev : null;
  while (cur) {
    if (isEl(cur)) return cur;
    cur = cur.prev;
  }
  return null;
}

/**
 * Previous sibling that is part of the table body. markdownify counts a
 * <caption> or <colgroup> as a previous row, which drops the header separator
 * and leaves a table that GFM does not render; docmelt skips them.
 */
function prevRowSibling(el: AnyNode | null): Element | null {
  let cur = prevElementSibling(el);
  while (cur && (cur.name === "caption" || cur.name === "colgroup" || cur.name === "col")) cur = prevElementSibling(cur);
  return cur;
}

/** Descendant elements with one of the given names, in document order (iterative: deep trees are fine). */
function findAll(root: AnyNode | null | undefined, names: Set<string>, out: Element[] = []): Element[] {
  if (!root || !("children" in root)) return out;
  const stack: AnyNode[] = [];
  const kids = root.children as AnyNode[];
  for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  while (stack.length) {
    const c = stack.pop()!;
    if (!isEl(c)) continue;
    if (names.has(c.name)) out.push(c);
    const ck = c.children as AnyNode[];
    for (let i = ck.length - 1; i >= 0; i--) stack.push(ck[i]!);
  }
  return out;
}

function chomp(text: string): [string, string, string] {
  const prefix = text && text[0] === " " ? " " : "";
  const suffix = text && text[text.length - 1] === " " ? " " : "";
  return [prefix, suffix, stripPy(text)];
}

function childFlags(name: string, f: Flags): Flags {
  const pre = f.pre || name === "pre";
  const li = f.li || name === "li";
  const inline = f.inline || isHeading(name) || name === "td" || name === "th";
  const noformat = f.noformat || name === "pre" || name === "code" || name === "kbd" || name === "samp";
  if (pre === f.pre && li === f.li && inline === f.inline && noformat === f.noformat) return f;
  return { pre, li, inline, noformat };
}

function escapeText(text: string): string {
  if (!text) return "";
  return text.replace(/\*/g, "\\*").replace(/_/g, "\\_");
}

function colspanOf(el: Element): number {
  const cs = el.attribs.colspan;
  if (cs !== undefined && /^\d+$/.test(cs)) return Math.max(1, Math.min(1000, parseInt(cs, 10)));
  return 1;
}

function indentLines(text: string, indent: string): string {
  return text
    .split("\n")
    .map((l) => (l ? indent + l : ""))
    .join("\n");
}

type ConvertFn = (c: Converter, el: Element, text: string, f: Flags) => string;

const inline =
  (markup: string): ConvertFn =>
  (_c, _el, text, f) => {
    if (f.noformat) return text;
    const [p, s, t] = chomp(text);
    if (!t) return "";
    return p + markup + t + markup + s;
  };

const convertCode: ConvertFn = (_c, _el, text, f) => {
  if (f.noformat) return text;
  const [p, s, t0] = chomp(text);
  if (!t0) return "";
  let maxRun = 0;
  for (const m of t0.matchAll(/`+/g)) maxRun = Math.max(maxRun, m[0].length);
  const delim = "`".repeat(maxRun + 1);
  const t = maxRun > 0 ? " " + t0 + " " : t0;
  return p + delim + t + delim + s;
};

const convertDiv: ConvertFn = (_c, _el, text, f) => {
  if (f.inline) return " " + stripPy(text) + " ";
  const t = stripPy(text);
  return t ? "\n\n" + t + "\n\n" : "";
};

const convertList: ConvertFn = (_c, el, text, f) => {
  let beforeParagraph = false;
  const next = nextBlockContentSibling(el);
  if (next && !(isEl(next) && (next.name === "ul" || next.name === "ol"))) beforeParagraph = true;
  if (f.li) return "\n" + rstripPy(text);
  return "\n\n" + text + (beforeParagraph ? "\n" : "");
};

// Unlike markdownify, "|" inside a cell is escaped so it cannot split the cell,
// and a table nested inside a cell is flattened to "a / b; c / d".
const convertCell: ConvertFn = (_c, el, text, f) => {
  if (f.inline) return stripPy(text).replace(/\n/g, " ") + " / ";
  return (
    " " +
    stripPy(text)
      .replace(/\n/g, " ")
      .replace(/(?<!\\)(\\*)\|/g, (_m, bs: string) => bs + bs + "\\|") +
    " |".repeat(colspanOf(el))
  );
};

function directCells(tr: Element): Element[] {
  return (tr.children as AnyNode[]).filter((c): c is Element => isEl(c) && (c.name === "td" || c.name === "th"));
}

const CONVERTERS: Record<string, ConvertFn> = {
  a: (_c, el, text, f) => {
    // markitdown's convert_a: drop non-http(s)/file schemes, quote the path.
    const [prefix, suffix, t] = chomp(text);
    if (!t) return "";
    if (f.pre) return t;
    let href = el.attribs.href;
    const title = el.attribs.title;
    if (href) {
      const u = urlparse(href);
      if (u.scheme && !["http", "https", "file"].includes(u.scheme.toLowerCase())) return prefix + t + suffix;
      href = urlunparse({ ...u, path: quotePathPreservingPercent(u.path) });
    }
    if (t.replace(/\\_/g, "_") === href && !title) return `<${href}>`;
    const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : "";
    return href ? `${prefix}[${t}](${href}${titlePart})${suffix}` : t;
  },
  b: inline("**"),
  strong: inline("**"),
  em: inline("*"),
  i: inline("*"),
  del: inline("~~"),
  s: inline("~~"),
  strike: inline("~~"),
  sub: inline(""),
  sup: inline(""),
  u: (_c, _el, text) => {
    if (!stripPy(text)) return text;
    const [p, s, t] = chomp(text);
    if (!t) return "";
    return `${p}<u>${t}</u>${s}`;
  },
  blockquote: (_c, _el, text, f) => {
    let t = stripChars(text || "", " \t\r\n");
    if (f.inline) return " " + t + " ";
    if (!t) return "\n";
    t = t
      .split("\n")
      .map((l) => (l ? "> " + l : ">"))
      .join("\n");
    return "\n" + t + "\n\n";
  },
  br: (_c, _el, text, f) => {
    if (f.inline) return text ? text + " " : " ";
    return "  \n" + text;
  },
  code: convertCode,
  kbd: convertCode,
  samp: convertCode,
  div: convertDiv,
  article: convertDiv,
  section: convertDiv,
  dl: convertDiv,
  dd: (_c, _el, text, f) => {
    let t = stripPy(text || "");
    if (f.inline) return " " + t + " ";
    if (!t) return "\n";
    t = indentLines(t, "    ");
    t = ":" + t.slice(1);
    return t + "\n";
  },
  dt: (_c, _el, text, f) => {
    let t = stripPy(text || "");
    t = t.replace(RE_ALL_WS, " ");
    if (f.inline) return " " + t + " ";
    if (!t) return "\n";
    return "\n\n" + t + "\n";
  },
  hr: () => "\n\n---\n\n",
  img: (c, el) => {
    // markitdown's convert_img: prefer data-src over placeholder data URIs,
    // and truncate data URIs unless asked to keep them.
    let alt = el.attribs.alt || "";
    let src = el.attribs.src || "";
    const dataSrc = el.attribs["data-src"] || "";
    const keep = !!c.opts.keepDataUris;
    if (dataSrc && (!src || (src.slice(0, 5).toLowerCase() === "data:" && !keep))) src = dataSrc;
    const title = el.attribs.title || "";
    const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : "";
    alt = alt.replace(/\n/g, " ");
    if (src.slice(0, 5).toLowerCase() === "data:" && !keep) src = src.split(",")[0] + "...";
    return `![${alt}](${src}${titlePart})`;
  },
  input: (_c, el) => (el.attribs.type === "checkbox" ? ("checked" in el.attribs ? "[x] " : "[ ] ") : ""),
  video: (_c, el, text, f) => {
    if (f.inline) return text;
    let src = el.attribs.src || "";
    if (!src) {
      const source = findAll(el, new Set(["source"])).find((s) => s.attribs.src !== undefined);
      if (source) src = source.attribs.src || "";
    }
    const poster = el.attribs.poster || "";
    if (src && poster) return `[![${text}](${poster})](${src})`;
    if (src) return `[${text}](${src})`;
    if (poster) return `![${text}](${poster})`;
    return text;
  },
  ul: convertList,
  ol: convertList,
  li: (_c, el, text) => {
    let t = stripPy(text || "");
    if (!t) return "\n";
    const parent = el.parent;
    let bullet: string;
    if (parent && nameOf(parent) === "ol") {
      const startAttr = (parent as Element).attribs.start;
      const start = startAttr && /^\d+$/.test(startAttr) ? parseInt(startAttr, 10) : 1;
      let prevLi = 0;
      for (let s = el.prev; s; s = s.prev) if (isEl(s) && s.name === "li") prevLi++;
      bullet = `${start + prevLi}.`;
    } else {
      let depth = -1;
      for (let e: AnyNode | null = el; e; e = e.parent) if (nameOf(e) === "ul") depth++;
      bullet = BULLETS[((depth % 3) + 3) % 3]!;
    }
    bullet += " ";
    const width = bullet.length;
    t = indentLines(t, " ".repeat(width));
    t = bullet + t.slice(width);
    return t + "\n";
  },
  p: (_c, _el, text, f) => {
    if (f.inline) return " " + stripChars(text, " \t\r\n") + " ";
    const t = stripChars(text, " \t\r\n");
    return t ? "\n\n" + t + "\n\n" : "";
  },
  pre: (_c, _el, text) => {
    if (!text) return "";
    let t = text.replace(/^[ \n]*\n/, "");
    t = rstripChars(t, " \n");
    return "\n\n```\n" + t + "\n```\n\n";
  },
  q: (_c, _el, text) => '"' + text + '"',
  script: () => "",
  style: () => "",
  table: (_c, _el, text, f) => {
    if (f.inline) return " " + stripPy(text).replace(/[;\s]+$/, "") + " ";
    return "\n\n" + stripPy(text) + "\n\n";
  },
  caption: (_c, _el, text) => stripPy(text) + "\n\n",
  figcaption: (_c, _el, text) => "\n\n" + stripPy(text) + "\n\n",
  td: convertCell,
  th: convertCell,
  tr: (_c, el, text, f) => {
    if (f.inline) return stripPy(text).replace(/\s*\/$/, "") + "; ";
    // markdownify counts nested cells too (find_all); count this row's own cells.
    const cells = directCells(el);
    const isFirstRow = prevRowSibling(el) === null;
    const parent = el.parent;
    const parentName = nameOf(parent);
    const isHeadRow =
      cells.every((c) => c.name === "th") ||
      (parentName === "thead" && findAll(parent, new Set(["tr"])).length === 1);
    const isHeadRowMissing =
      (isFirstRow && parentName !== "tbody") ||
      (isFirstRow && parentName === "tbody" && findAll(parent?.parent ?? null, new Set(["thead"])).length < 1);
    let full = 0;
    for (const c of cells) full += colspanOf(c);
    let over = "";
    let under = "";
    if (isHeadRow && isFirstRow) {
      under = "| " + new Array(full).fill("---").join(" | ") + " |\n";
    } else if (
      isHeadRowMissing ||
      (isFirstRow && (parentName === "table" || (parentName === "tbody" && prevRowSibling(parent) === null)))
    ) {
      over = "| " + new Array(full).fill("").join(" | ") + " |\n";
      over += "| " + new Array(full).fill("---").join(" | ") + " |\n";
    }
    return over + "|" + text + "\n" + under;
  },
  "[document]": (_c, _el, text) => stripChars(text, "\n"),
};

class Converter {
  constructor(readonly opts: HtmlToMarkdownOptions) {}

  processElement(node: AnyNode, f: Flags): string {
    if (node.type === "text" || node.type === "cdata") return this.processText(node, f);
    return this.processTag(node as Element | Document, f);
  }

  private canIgnore(el: AnyNode, inside: boolean): boolean {
    if (isEl(el)) return false;
    if (el.type === "text" || el.type === "cdata") {
      if (stripPy(nodeText(el)) !== "") return false;
      if (inside && (!el.prev || !el.next)) return true;
      if (removeOutside(el.prev) || removeOutside(el.next)) return true;
      return false;
    }
    return true; // comments, doctype and processing instructions
  }

  processTag(node: Element | Document, f: Flags): string {
    const name = nameOf(node) ?? "";
    const inside = removeInside(node);
    const cf = childFlags(name, f);
    const strings: string[] = [];
    for (const el of node.children as AnyNode[]) {
      if (this.canIgnore(el, inside)) continue;
      const s = this.processElement(el, cf);
      if (s) strings.push(s);
    }
    let text: string;
    if (name === "pre" || f.pre) {
      text = strings.join("");
    } else {
      // Collapse newlines at child boundaries, keeping at most two.
      const parts: string[] = [""];
      for (const s of strings) {
        let a = 0;
        while (a < s.length && s.charCodeAt(a) === 10) a++;
        let b = s.length;
        while (b > a && s.charCodeAt(b - 1) === 10) b--;
        let lead = s.slice(0, a);
        const content = s.slice(a, b);
        const trail = s.slice(b);
        if (parts[parts.length - 1] && lead) {
          const prevTrail = parts.pop()!;
          lead = "\n".repeat(Math.min(2, Math.max(prevTrail.length, lead.length)));
        }
        parts.push(lead, content, trail);
      }
      text = parts.join("");
    }
    const fn = CONVERTERS[name] ?? headingConverter(name);
    if (fn) text = fn(this, node as Element, text, f);
    return text;
  }

  processText(el: AnyNode, f: Flags): string {
    let text = nodeText(el);
    if (!f.pre) text = text.replace(RE_NEWLINE_WS, "\n").replace(RE_WS, " ");
    if (!f.noformat) text = escapeText(text);
    const parentInside = removeInside(el.parent);
    if (removeOutside(el.prev) || (parentInside && !el.prev)) text = lstripChars(text, " \t\r\n");
    if (removeOutside(el.next) || (parentInside && !el.next)) text = rstripPy(text);
    return text;
  }
}

const headingCache = new Map<string, ConvertFn | null>();
function headingConverter(name: string): ConvertFn | null {
  let fn = headingCache.get(name);
  if (fn !== undefined) return fn;
  const m = RE_HEADING.exec(name);
  fn = m
    ? (_c, _el, text, f) => {
        if (f.inline) return text;
        const n = Math.max(1, Math.min(6, parseInt(m[1]!, 10)));
        const t = stripPy(text).replace(RE_ALL_WS, " ");
        return "\n\n" + "#".repeat(n) + " " + t + "\n\n";
      }
    : null;
  headingCache.set(name, fn);
  return fn;
}

export function parseHtml(html: string): Document {
  return parseDocument(html, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true });
}

function removeScriptsAndStyles(root: AnyNode): void {
  const doomed = findAll(root, new Set(["script", "style"]));
  for (const el of doomed) removeElement(el);
}

/** BeautifulSoup's `.string`: the text of a node with exactly one string child. */
function bsString(el: Element): string | null {
  const kids = el.children as AnyNode[];
  if (kids.length !== 1) return null;
  const k = kids[0]!;
  if (k.type === "text") return k.data;
  if (isEl(k)) return bsString(k);
  return null;
}

/** Plain-text fallback for documents too deeply nested to convert recursively. */
function plainText(root: AnyNode): string {
  const out: string[] = [];
  const stack: AnyNode[] = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.type === "text") {
      const t = stripPy(n.data);
      if (t) out.push(t);
    } else if ("children" in n) {
      const kids = n.children as AnyNode[];
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
    }
  }
  return out.join("\n");
}

/** Convert a parsed DOM node the way markdownify's convert_soup does. */
export function convertNode(node: Element | Document, opts: HtmlToMarkdownOptions = {}): string {
  const c = new Converter(opts);
  try {
    return c.processTag(node, NO_FLAGS);
  } catch (err) {
    if (err instanceof RangeError) return plainText(node);
    throw err;
  }
}

/** markitdown's HtmlConverter: drop script/style, convert <body> (or the whole document), strip. */
export function htmlToMarkdown(html: string, opts: HtmlToMarkdownOptions = {}): HtmlResult {
  const doc = parseHtml(html);
  removeScriptsAndStyles(doc);
  const body = findAll(doc, new Set(["body"]))[0];
  const titleEl = findAll(doc, new Set(["title"]))[0];
  const title = titleEl ? bsString(titleEl) : null;
  const md = stripPy(convertNode(body ?? doc, opts));
  return { markdown: md, title };
}

/** Convert an HTML fragment (no body lookup, no final strip), as markitdown does for feed items. */
export function htmlFragmentToMarkdown(html: string, opts: HtmlToMarkdownOptions = {}): string {
  return convertNode(parseHtml(html), opts);
}

export { findAll as findAllElements, bsString };
