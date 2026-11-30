// PPTX -> Markdown. Follows markitdown's PptxConverter (MIT License,
// Copyright (c) Microsoft Corporation) and the python-pptx behaviour it relies
// on: shapes sorted by position (placeholders inherit their position from the
// layout and master), the idx-0 placeholder is the title, tables go through
// the HTML converter, charts become data tables, and notes are appended.
// Differences: a line break inside a paragraph is "\n" instead of python-pptx's
// vertical tab, and content wrapped in mc:AlternateContent is read from its
// fallback branch instead of being skipped.

import { htmlToMarkdown } from "../html2md";
import { escapeHtml, pyFloatRepr, stripPy } from "../util/text";
import { ZipArchive, zipLimits } from "../util/zip";
import {
  attr,
  child,
  childrenNamed,
  descendants,
  elements,
  firstDescendant,
  localName,
  parseXml,
  path,
  readRels,
  rootElement,
  textContent,
  type Element,
  type Relationship,
} from "../util/xml";
import type { ConvertOptions, ConverterOutput } from "../types";

const SHAPE_TAGS = new Set(["sp", "grpSp", "graphicFrame", "cxnSp", "pic", "contentPart"]);

const BASE_PH_TYPE: Record<string, string> = {
  body: "body", chart: "body", clipArt: "body", ctrTitle: "title", dgm: "body", dt: "dt", ftr: "ftr",
  media: "body", obj: "body", pic: "body", sldNum: "sldNum", subTitle: "body", tbl: "body", title: "title",
};

interface Pos {
  x: number | null;
  y: number | null;
}

interface PlaceholderInfo {
  type: string;
  idx: number;
}

function nvPr(shape: Element): Element | undefined {
  for (const e of elements(shape)) {
    const n = localName(e.name);
    if (n.startsWith("nv") && n.endsWith("Pr")) return child(e, "nvPr");
  }
  return undefined;
}

function cNvPr(shape: Element): Element | undefined {
  for (const e of elements(shape)) {
    const n = localName(e.name);
    if (n.startsWith("nv") && n.endsWith("Pr")) return child(e, "cNvPr");
  }
  return undefined;
}

function placeholderOf(shape: Element): PlaceholderInfo | null {
  const ph = child(nvPr(shape), "ph");
  if (!ph) return null;
  const idx = parseInt(attr(ph, "idx") ?? "0", 10);
  return { type: attr(ph, "type") ?? "obj", idx: Number.isFinite(idx) ? idx : 0 };
}

function ownPos(shape: Element): Pos {
  const n = localName(shape.name);
  let xfrm: Element | undefined;
  if (n === "graphicFrame") xfrm = child(shape, "xfrm");
  else if (n === "grpSp") xfrm = path(shape, "grpSpPr", "xfrm");
  else xfrm = path(shape, "spPr", "xfrm");
  const off = child(xfrm, "off");
  if (!off) return { x: null, y: null };
  const x = attr(off, "x");
  const y = attr(off, "y");
  return { x: x !== undefined ? parseInt(x, 10) : null, y: y !== undefined ? parseInt(y, 10) : null };
}

/** Direct shape children of a shape tree, unwrapping mc:AlternateContent. */
function shapeChildren(tree: Element | undefined): Element[] {
  const out: Element[] = [];
  for (const e of elements(tree)) {
    const n = localName(e.name);
    if (SHAPE_TAGS.has(n)) out.push(e);
    else if (n === "AlternateContent") {
      const branch = child(e, "Fallback") ?? child(e, "Choice");
      for (const inner of elements(branch)) if (SHAPE_TAGS.has(localName(inner.name))) out.push(inner);
    }
  }
  return out;
}

function paragraphText(p: Element): string {
  let s = "";
  for (const e of elements(p)) {
    const n = localName(e.name);
    if (n === "r" || n === "fld") s += textContent(child(e, "t"));
    else if (n === "br") s += "\n";
  }
  return s;
}

function textFrameText(txBody: Element | undefined): string {
  if (!txBody) return "";
  return childrenNamed(txBody, "p").map(paragraphText).join("\n");
}

class Deck {
  readonly zip: ZipArchive;
  private readonly parsed = new Map<string, Element | undefined>();
  private contentTypes: Map<string, string> | null = null;
  private overrides: Map<string, string> | null = null;

  constructor(bytes: Uint8Array, budget?: { inflated: number }) {
    this.zip = new ZipArchive(bytes, zipLimits(budget));
  }

  xml(part: string | undefined): Element | undefined {
    if (!part) return undefined;
    if (!this.parsed.has(part)) {
      const text = this.zip.tryReadText(part);
      this.parsed.set(part, text === undefined ? undefined : rootElement(parseXml(text)));
    }
    return this.parsed.get(part);
  }

  contentType(part: string): string | undefined {
    if (!this.contentTypes) {
      this.contentTypes = new Map();
      this.overrides = new Map();
      const ct = this.xml("[Content_Types].xml");
      for (const d of childrenNamed(ct, "Default")) this.contentTypes.set((attr(d, "Extension") ?? "").toLowerCase(), attr(d, "ContentType") ?? "");
      for (const o of childrenNamed(ct, "Override")) this.overrides!.set((attr(o, "PartName") ?? "").replace(/^\//, ""), attr(o, "ContentType") ?? "");
    }
    const ext = part.slice(part.lastIndexOf(".") + 1).toLowerCase();
    return this.overrides!.get(part) ?? this.contentTypes.get(ext);
  }

  mainPart(): string {
    const rels = readRels(this.zip, "");
    for (const r of rels.values()) if (r.type.endsWith("/officeDocument")) return r.target;
    return "ppt/presentation.xml";
  }
}

function relOfType(rels: Map<string, Relationship>, suffix: string): Relationship | undefined {
  for (const r of rels.values()) if (r.type.endsWith(suffix)) return r;
  return undefined;
}

/** Positions inherited by slide placeholders: layout by idx, then master by type. */
function inheritedPositions(deck: Deck, layoutPath: string | undefined) {
  const byIdx = new Map<number, Pos>();
  const masterByType = new Map<string, Pos>();
  if (!layoutPath) return { byIdx };
  const layout = deck.xml(layoutPath);
  const masterPath = relOfType(readRels(deck.zip, layoutPath), "/slideMaster")?.target;
  const master = deck.xml(masterPath);
  for (const s of shapeChildren(path(master, "cSld", "spTree"))) {
    const ph = placeholderOf(s);
    if (ph && !masterByType.has(ph.type)) masterByType.set(ph.type, ownPos(s));
  }
  for (const s of shapeChildren(path(layout, "cSld", "spTree"))) {
    const ph = placeholderOf(s);
    if (!ph || byIdx.has(ph.idx)) continue;
    const own = ownPos(s);
    if (own.x !== null || own.y !== null) byIdx.set(ph.idx, own);
    else {
      const base = BASE_PH_TYPE[ph.type];
      byIdx.set(ph.idx, (base && masterByType.get(base)) || { x: null, y: null });
    }
  }
  return { byIdx };
}

function sortShapes(shapes: Element[], inherit: { byIdx: Map<number, Pos> } | null): Element[] {
  const keyed = shapes.map((s) => {
    let p = ownPos(s);
    if (inherit && p.x === null && p.y === null) {
      const ph = placeholderOf(s);
      if (ph) p = inherit.byIdx.get(ph.idx) ?? p;
    }
    return { s, top: p.y ?? -Infinity, left: p.x ?? -Infinity };
  });
  keyed.sort((a, b) => (a.top !== b.top ? (a.top < b.top ? -1 : 1) : a.left !== b.left ? (a.left < b.left ? -1 : 1) : 0));
  return keyed.map((k) => k.s);
}

function graphicData(frame: Element): Element | undefined {
  return path(frame, "graphic", "graphicData");
}

function tableMarkdown(tbl: Element, opts: ConvertOptions): string {
  let html = "<html><body><table>";
  let first = true;
  for (const tr of childrenNamed(tbl, "tr")) {
    html += "<tr>";
    for (const tc of childrenNamed(tr, "tc")) {
      const text = escapeHtml(textFrameText(child(tc, "txBody")));
      html += first ? `<th>${text}</th>` : `<td>${text}</td>`;
    }
    html += "</tr>";
    first = false;
  }
  html += "</table></body></html>";
  return stripPy(htmlToMarkdown(html, { keepDataUris: opts.keepDataUris }).markdown) + "\n";
}

function ptValues(container: Element | undefined): Map<number, string> {
  const out = new Map<number, string>();
  if (!container) return out;
  for (const pt of descendants(container, "pt")) {
    const idx = parseInt(attr(pt, "idx") ?? "", 10);
    if (Number.isFinite(idx)) out.set(idx, textContent(child(pt, "v")));
  }
  return out;
}

function ptCount(container: Element | undefined): number {
  const pc = container ? firstDescendant(container, "ptCount") : undefined;
  const n = parseInt(attr(pc, "val") ?? "", 10);
  return Number.isFinite(n) ? n : 0;
}

function chartMarkdown(chart: Element | undefined): string {
  try {
    if (!chart) throw new Error("missing chart part");
    const c = child(chart, "chart");
    let md = "\n\n### Chart";
    const rich = path(c, "title", "tx", "rich");
    if (rich) md += `: ${textFrameText(rich)}`;
    md += "\n\n";
    const plotArea = child(c, "plotArea");
    const plots = elements(plotArea).filter((e) => localName(e.name).endsWith("Chart"));
    if (!plots.length) throw new Error("no plots");
    const firstSer = childrenNamed(plots[0], "ser")[0];
    const cat = child(firstSer, "cat");
    let catContainer = cat;
    const multi = cat ? firstDescendant(cat, "multiLvlStrCache") : undefined;
    if (multi) catContainer = childrenNamed(multi, "lvl")[0] ?? multi;
    const catVals = ptValues(catContainer);
    const nCat = catContainer ? Math.max(ptCount(catContainer), catVals.size) : 0;
    const categories: string[] = [];
    for (let i = 0; i < nCat; i++) categories.push(catVals.get(i) ?? "");
    const series = plots
      .flatMap((p) => childrenNamed(p, "ser"))
      .map((s, order) => ({ s, idx: parseInt(attr(child(s, "idx"), "val") ?? String(order), 10) }))
      .sort((a, b) => a.idx - b.idx)
      .map((x) => x.s);
    const names = series.map((s) => {
      const tx = child(s, "tx");
      if (!tx) return "";
      const v = firstDescendant(tx, "v");
      return v ? textContent(v) : "";
    });
    const values = series.map((s) => {
      const val = child(s, "val") ?? child(s, "yVal");
      const pts = ptValues(val);
      const n = ptCount(val);
      const out: (number | null)[] = [];
      for (let i = 0; i < n; i++) {
        const v = pts.get(i);
        out.push(v === undefined || v === "" ? null : Number(v));
      }
      return out;
    });
    const rows: string[][] = [["Category", ...names]];
    categories.forEach((cat, i) => {
      rows.push([cat, ...values.map((sv) => (i < sv.length && sv[i] !== null ? pyFloatRepr(sv[i]!) : "None"))]);
    });
    const lines = rows.map((r) => "| " + r.join(" | ") + " |");
    const sep = "|" + new Array(rows[0]!.length).fill("---").join("|") + "|";
    return md + [lines[0], sep, ...lines.slice(1)].join("\n");
  } catch {
    return "\n\n[unsupported chart]\n\n";
  }
}

function pictureMarkdown(deck: Deck, shape: Element, rels: Map<string, Relationship>, opts: ConvertOptions): string {
  const nv = cNvPr(shape);
  const name = attr(nv, "name") ?? "";
  let alt = (attr(nv, "descr") ?? "").trim() ? attr(nv, "descr")! : name;
  alt = alt.replace(/[\r\n[\]]/g, " ").replace(/\s+/g, " ").trim();
  if (opts.keepDataUris) {
    const embed = attr(firstDescendant(shape, "blip"), "embed");
    const rel = embed ? rels.get(embed) : undefined;
    if (rel && !rel.external && deck.zip.has(rel.target)) {
      const blob = deck.zip.read(rel.target);
      const type = deck.contentType(rel.target) || "image/png";
      return `\n![${alt}](data:${type};base64,${Buffer.from(blob).toString("base64")})\n`;
    }
  }
  const file = name.replace(/[^\p{L}\p{N}_]/gu, "") + ".jpg";
  return `\n![${alt}](${file})\n`;
}

export async function convertPptx(bytes: Uint8Array, opts: ConvertOptions): Promise<ConverterOutput> {
  const deck = new Deck(bytes, opts.zipBudget);
  const presPath = deck.mainPart();
  const pres = deck.xml(presPath);
  if (!pres) throw new Error("not a presentation (no ppt/presentation.xml)");
  const presRels = readRels(deck.zip, presPath);
  const slidePaths: string[] = [];
  for (const id of childrenNamed(child(pres, "sldIdLst"), "sldId")) {
    // The relationship id is the prefixed "r:id"; the bare "id" is the numeric slide id.
    const key = Object.keys(id.attribs).find((k) => k.includes(":") && localName(k) === "id");
    const rid = key ? id.attribs[key] : undefined;
    const rel = rid ? presRels.get(rid) : undefined;
    if (rel && deck.zip.has(rel.target)) slidePaths.push(rel.target);
  }

  let md = "";
  slidePaths.forEach((slidePath, i) => {
    md += `\n\n<!-- Slide number: ${i + 1} -->\n`;
    const slide = deck.xml(slidePath);
    const rels = readRels(deck.zip, slidePath);
    const inherit = inheritedPositions(deck, relOfType(rels, "/slideLayout")?.target);
    const top = shapeChildren(path(slide, "cSld", "spTree"));
    const title = top.find((s) => placeholderOf(s)?.idx === 0);

    const visit = (shape: Element) => {
      const kind = localName(shape.name);
      if (kind === "pic") md += pictureMarkdown(deck, shape, rels, opts);
      if (kind === "graphicFrame") {
        const gd = graphicData(shape);
        const uri = attr(gd, "uri") ?? "";
        const tbl = child(gd, "tbl");
        if (tbl) md += tableMarkdown(tbl, opts);
        if (uri.endsWith("/chart")) {
          const rid = attr(child(gd, "chart"), "id");
          const rel = rid ? rels.get(rid) : undefined;
          md += chartMarkdown(rel ? deck.xml(rel.target) : undefined);
        }
      } else if (kind === "sp") {
        const text = textFrameText(child(shape, "txBody"));
        if (shape === title) {
          if (text.trim()) md += "# " + text.replace(/^\s+/, "") + "\n";
        } else md += text + "\n";
      }
      if (kind === "grpSp") {
        for (const sub of sortShapes(shapeChildren(shape), null)) visit(sub);
      }
    };
    for (const shape of sortShapes(top, inherit)) visit(shape);
    md = stripPy(md);

    const notesRel = relOfType(rels, "/notesSlide");
    if (notesRel) {
      const notes = deck.xml(notesRel.target);
      const body = shapeChildren(path(notes, "cSld", "spTree")).find((s) => placeholderOf(s)?.type === "body");
      const notesText = body ? textFrameText(child(body, "txBody")) : "";
      if (notesText.trim()) {
        md += "\n\n### Notes:\n" + notesText;
        md = stripPy(md);
      }
    }
  });
  return { markdown: stripPy(md), title: null };
}
