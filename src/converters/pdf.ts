// PDF (text layer) -> Markdown, with pdf.js (via unpdf) doing the parsing.
//
// markitdown 0.1.9 checks every page for "form-style" content (words aligned
// in three or more columns) with pdfplumber and renders those pages as tables;
// otherwise it uses pdfminer's extract_text for the whole document. docmelt
// follows the same plan: the column detector below is a port of markitdown's
// _extract_form_content_from_words (MIT License, Copyright (c) Microsoft
// Corporation), and the prose path groups pdf.js text runs into lines and
// paragraphs with pdfminer's default margins. Pages are separated by a blank
// line instead of a form feed. Scanned pages without a text layer produce no
// text (no OCR).

import type { ConvertOptions, ConverterOutput } from "../types";

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

interface Frag {
  str: string;
  x0: number;
  x1: number;
  base: number; // baseline, device space (y grows downwards)
  size: number;
}

interface Line {
  text: string;
  x0: number;
  x1: number;
  base: number;
  size: number;
}

interface Word {
  text: string;
  x0: number;
  x1: number;
  top: number;
}

const cpLen = (s: string) => [...s].length;
const ljust = (s: string, w: number) => s + " ".repeat(Math.max(0, w - cpLen(s)));

function mul(a: number[], b: number[]): number[] {
  return [
    a[0]! * b[0]! + a[2]! * b[1]!,
    a[1]! * b[0]! + a[3]! * b[1]!,
    a[0]! * b[2]! + a[2]! * b[3]!,
    a[1]! * b[2]! + a[3]! * b[3]!,
    a[0]! * b[4]! + a[2]! * b[5]! + a[4]!,
    a[1]! * b[4]! + a[3]! * b[5]! + a[5]!,
  ];
}

/** Python's round(): halves go to the even neighbour. */
function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

function toFrags(items: TextItem[], viewportTransform: number[]): Frag[] {
  const out: Frag[] = [];
  for (const it of items) {
    if (!it.str) continue;
    const m = mul(viewportTransform, it.transform);
    const size = Math.hypot(m[2]!, m[3]!) || it.height || 10;
    out.push({ str: it.str, x0: m[4]!, x1: m[4]! + it.width, base: m[5]!, size });
  }
  return out;
}

// ---------------------------------------------------------------- prose (pdfminer-like)

function buildLines(frags: Frag[], charMargin = 1.0): Line[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  for (const f of frags) {
    const sameLine =
      cur !== null &&
      Math.abs(f.base - cur.base) <= 0.5 * Math.min(f.size, cur.size) &&
      f.x0 >= cur.x1 - 0.5 * f.size &&
      f.x0 - cur.x1 <= charMargin * Math.max(f.size, cur.size);
    if (cur && sameLine) {
      const gap = f.x0 - cur.x1;
      if (gap > 0.1 * Math.max(f.size, cur.size) && !/\s$/.test(cur.text) && !/^\s/.test(f.str)) cur.text += " ";
      cur.text += f.str;
      cur.x1 = Math.max(cur.x1, f.x1);
      cur.size = Math.max(cur.size, f.size);
    } else {
      cur = { text: f.str, x0: f.x0, x1: f.x1, base: f.base, size: f.size };
      lines.push(cur);
    }
  }
  for (const l of lines) l.text = l.text.replace(/\s+$/, "");
  return lines.filter((l) => l.text.trim() !== "");
}

function sameBox(a: Line, b: Line): boolean {
  const h = Math.max(a.size, b.size);
  const d = 0.5 * h;
  const aBottom = a.base + 0.2 * a.size;
  const bTop = b.base - 0.8 * b.size;
  const gap = bTop - aBottom;
  if (gap > d || gap < -d) return false;
  if (Math.abs(a.size - b.size) > d) return false;
  const aligned =
    Math.abs(a.x0 - b.x0) <= d || Math.abs(a.x1 - b.x1) <= d || Math.abs((a.x0 + a.x1) / 2 - (b.x0 + b.x1) / 2) <= d;
  return aligned;
}

function proseText(lines: Line[]): string {
  let out = "";
  let box: Line[] = [];
  const flush = () => {
    if (box.length) out += box.map((l) => l.text).join("\n") + "\n\n";
    box = [];
  };
  for (const l of lines) {
    if (box.length && !sameBox(box[box.length - 1]!, l)) flush();
    box.push(l);
  }
  flush();
  return out;
}

/** pdfplumber's extract_text(): words joined by spaces, one line per row. */
function simpleText(frags: Frag[]): string {
  const rows: Frag[][] = [];
  for (const f of [...frags].sort((a, b) => a.base - b.base || a.x0 - b.x0)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0]!.base - f.base) <= 3) row.push(f);
    else rows.push([f]);
  }
  return rows
    .map((r) => {
      r.sort((a, b) => a.x0 - b.x0);
      let s = "";
      let x1 = -Infinity;
      for (const f of r) {
        if (s && f.x0 - x1 > 3 && !/\s$/.test(s) && !/^\s/.test(f.str)) s += " ";
        s += f.str;
        x1 = Math.max(x1, f.x1);
      }
      return s.trim();
    })
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------- form/table pages (markitdown port)

function toWords(frags: Frag[]): Word[] {
  const words: Word[] = [];
  let cur: (Word & { base: number }) | null = null;
  for (const f of frags) {
    const top = f.base - 0.8 * f.size;
    if (f.str.trim() === "") {
      // pdf.js reports gaps between text runs as whitespace items. A narrow one
      // stands for real space glyphs (same word, as pdfplumber's
      // keep_blank_chars sees it); a wide one separates columns.
      if (cur && f.x1 - f.x0 <= 1.5 * f.size && Math.abs(f.base - cur.base) <= 3) {
        // A space glyph is about 0.28 em wide in common fonts.
        cur.text += " ".repeat(Math.max(1, Math.min(8, Math.round((f.x1 - f.x0) / (0.278 * f.size)))));
        cur.x1 = Math.max(cur.x1, f.x1);
      } else cur = null;
      continue;
    }
    if (cur && Math.abs(f.base - cur.base) <= 3 && f.x0 - cur.x1 <= 3 && f.x0 >= cur.x0) {
      cur.text += f.str;
      cur.x1 = Math.max(cur.x1, f.x1);
    } else {
      cur = { text: f.str, x0: f.x0, x1: f.x1, top, base: f.base };
      words.push(cur);
    }
  }
  return words
    .map((w) => ({ text: w.text.trim(), x0: w.x0, x1: w.x1, top: w.top }))
    .filter((w) => w.text !== "");
}

const PARTIAL_NUMBERING = /^\.\d+$/;

interface RowInfo {
  words: Word[];
  text: string;
  xGroups: number[];
  isParagraph: boolean;
  numColumns: number;
  hasPartial: boolean;
  isTableRow: boolean;
}

export function formContent(words: Word[], pageWidth: number): string | null {
  if (!words.length) return null;
  const yTol = 5;
  const byY = new Map<number, Word[]>();
  for (const w of words) {
    const key = pyRound(w.top / yTol) * yTol;
    const list = byY.get(key);
    if (list) list.push(w);
    else byY.set(key, [w]);
  }
  const keys = [...byY.keys()].sort((a, b) => a - b);
  const pageW = pageWidth || 612;
  const info: RowInfo[] = [];
  for (const k of keys) {
    const rw = byY.get(k)!.slice().sort((a, b) => a.x0 - b.x0);
    if (!rw.length) continue;
    const lineWidth = rw[rw.length - 1]!.x1 - rw[0]!.x0;
    const text = rw.map((w) => w.text).join(" ");
    const xGroups: number[] = [];
    for (const x of rw.map((w) => w.x0).sort((a, b) => a - b)) {
      if (!xGroups.length || x - xGroups[xGroups.length - 1]! > 50) xGroups.push(x);
    }
    info.push({
      words: rw,
      text,
      xGroups,
      isParagraph: lineWidth > pageW * 0.55 && cpLen(text) > 60,
      numColumns: xGroups.length,
      hasPartial: PARTIAL_NUMBERING.test(rw[0]!.text.trim()),
      isTableRow: false,
    });
  }
  const allX: number[] = [];
  for (const i of info) if (i.numColumns >= 3 && !i.isParagraph) allX.push(...i.xGroups);
  if (!allX.length) return null;
  allX.sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 0; i < allX.length - 1; i++) {
    const g = allX[i + 1]! - allX[i]!;
    if (g > 5) gaps.push(g);
  }
  let tol = 35;
  if (gaps.length >= 3) {
    const sg = gaps.slice().sort((a, b) => a - b);
    tol = Math.max(25, Math.min(50, sg[Math.floor(sg.length * 0.7)]!));
  }
  const cols: number[] = [];
  for (const x of allX) if (!cols.length || x - cols[cols.length - 1]! > tol) cols.push(x);
  if (cols.length <= 1) return null;
  const contentWidth = cols[cols.length - 1]! - cols[0]!;
  if (contentWidth / cols.length < 30) return null;
  if (cols.length / (contentWidth / 72) > 10) return null;
  if (cols.length > Math.max(15, Math.trunc(20 * (pageW / 612)))) return null;

  for (const i of info) {
    if (i.isParagraph || i.hasPartial) continue;
    const aligned = new Set<number>();
    for (const w of i.words) {
      for (let c = 0; c < cols.length; c++) {
        if (Math.abs(w.x0 - cols[c]!) < 40) {
          aligned.add(c);
          break;
        }
      }
    }
    i.isTableRow = aligned.size >= 2;
  }
  const regions: [number, number][] = [];
  for (let i = 0; i < info.length; ) {
    if (info[i]!.isTableRow) {
      const start = i;
      while (i < info.length && info[i]!.isTableRow) i++;
      regions.push([start, i]);
    } else i++;
  }
  const tableRows = regions.reduce((n, [a, b]) => n + (b - a), 0);
  if (info.length > 0 && tableRows / info.length < 0.2) return null;

  const n = cols.length;
  const cellsOf = (row: RowInfo): string[] => {
    const cells = new Array<string>(n).fill("");
    for (const w of row.words) {
      let col = n - 1;
      for (let c = 0; c < n - 1; c++) {
        if (w.x0 < cols[c + 1]! - 20) {
          col = c;
          break;
        }
      }
      cells[col] = cells[col] ? cells[col] + " " + w.text : w.text;
    }
    return cells;
  };
  const out: string[] = [];
  for (let idx = 0; idx < info.length; ) {
    const region = regions.find(([a]) => a === idx);
    if (region) {
      const [a, b] = region;
      const table = info.slice(a, b).map(cellsOf);
      const widths = new Array(n).fill(0).map((_, c) => Math.max(3, ...table.map((r) => cpLen(r[c]!))));
      const fmt = (r: string[]) => "| " + r.map((cell, c) => ljust(cell, widths[c]!)).join(" | ") + " |";
      out.push(fmt(table[0]!));
      out.push("| " + widths.map((w) => "-".repeat(w)).join(" | ") + " |");
      for (const r of table.slice(1)) out.push(fmt(r));
      idx = b;
    } else {
      out.push(info[idx]!.text);
      idx++;
    }
  }
  return out.join("\n");
}

/** markitdown's _merge_partial_numbering_lines (".1" on its own line joins the next line). */
export function mergePartialNumbering(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    const stripped = lines[i]!.trim();
    if (PARTIAL_NUMBERING.test(stripped)) {
      let j = i + 1;
      while (j < lines.length && !lines[j]!.trim()) j++;
      if (j < lines.length) {
        out.push(`${stripped} ${lines[j]!.trim()}`);
        i = j + 1;
        continue;
      }
    }
    out.push(lines[i]!);
    i++;
  }
  return out.join("\n");
}

/**
 * pdf.js expects ES2025 iterator helpers (Iterator.prototype.toArray, map...),
 * which Node.js only has from version 22. The standalone executable does not
 * need this; it keeps the Node.js bundle working on Node 18 and 20.
 */
function polyfillIteratorHelpers() {
  const g = globalThis as unknown as { Iterator?: { prototype: Record<string, unknown> } };
  const proto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) as Record<string, unknown>;
  if (!g.Iterator) {
    const Iterator = function Iterator() {} as unknown as { prototype: Record<string, unknown> };
    Iterator.prototype = proto;
    Object.defineProperty(globalThis, "Iterator", { value: Iterator, writable: true, configurable: true });
  }
  type It = Iterator<unknown>;
  function* mapGen(it: It, fn: (v: unknown, i: number) => unknown) {
    let i = 0;
    for (let r = it.next(); !r.done; r = it.next()) yield fn(r.value, i++);
  }
  function* filterGen(it: It, fn: (v: unknown, i: number) => unknown) {
    let i = 0;
    for (let r = it.next(); !r.done; r = it.next()) if (fn(r.value, i++)) yield r.value;
  }
  function* flatMapGen(it: It, fn: (v: unknown, i: number) => Iterable<unknown>) {
    let i = 0;
    for (let r = it.next(); !r.done; r = it.next()) yield* fn(r.value, i++);
  }
  function* takeGen(it: It, n: number) {
    for (let k = 0; k < n; k++) {
      const r = it.next();
      if (r.done) return;
      yield r.value;
    }
  }
  function* dropGen(it: It, n: number) {
    for (let k = 0; k < n; k++) if (it.next().done) return;
    for (let r = it.next(); !r.done; r = it.next()) yield r.value;
  }
  const helpers: Record<string, (this: It, ...a: never[]) => unknown> = {
    toArray(this: It) {
      const out: unknown[] = [];
      for (let r = this.next(); !r.done; r = this.next()) out.push(r.value);
      return out;
    },
    map(this: It, fn: (v: unknown, i: number) => unknown) {
      return mapGen(this, fn);
    },
    filter(this: It, fn: (v: unknown, i: number) => unknown) {
      return filterGen(this, fn);
    },
    flatMap(this: It, fn: (v: unknown, i: number) => Iterable<unknown>) {
      return flatMapGen(this, fn);
    },
    take(this: It, n: number) {
      return takeGen(this, n);
    },
    drop(this: It, n: number) {
      return dropGen(this, n);
    },
    forEach(this: It, fn: (v: unknown, i: number) => void) {
      let i = 0;
      for (let r = this.next(); !r.done; r = this.next()) fn(r.value, i++);
    },
    some(this: It, fn: (v: unknown, i: number) => unknown) {
      let i = 0;
      for (let r = this.next(); !r.done; r = this.next()) if (fn(r.value, i++)) return true;
      return false;
    },
    every(this: It, fn: (v: unknown, i: number) => unknown) {
      let i = 0;
      for (let r = this.next(); !r.done; r = this.next()) if (!fn(r.value, i++)) return false;
      return true;
    },
    find(this: It, fn: (v: unknown, i: number) => unknown) {
      let i = 0;
      for (let r = this.next(); !r.done; r = this.next()) if (fn(r.value, i++)) return r.value;
      return undefined;
    },
    reduce(this: It, fn: (acc: unknown, v: unknown, i: number) => unknown, ...init: unknown[]) {
      let i = 0;
      let acc: unknown;
      if (init.length) acc = init[0];
      else {
        const first = this.next();
        if (first.done) throw new TypeError("Reduce of empty iterator with no initial value");
        acc = first.value;
        i = 1;
      }
      for (let r = this.next(); !r.done; r = this.next()) acc = fn(acc, r.value, i++);
      return acc;
    },
  };
  for (const [name, fn] of Object.entries(helpers)) {
    if (typeof proto[name] !== "function") Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true });
  }
}

let pdfjsReady: Promise<typeof import("unpdf")> | null = null;
function loadPdfjs() {
  polyfillIteratorHelpers();
  // Promise.withResolvers is used by pdf.js; older runtimes need a shim.
  const P = Promise as unknown as { withResolvers?: unknown };
  if (typeof P.withResolvers !== "function") {
    P.withResolvers = function <T>() {
      let resolve!: (v: T) => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise<T>((a, b) => {
        resolve = a;
        reject = b;
      });
      return { promise, resolve, reject };
    };
  }
  pdfjsReady ??= import("unpdf");
  return pdfjsReady;
}

export async function convertPdf(bytes: Uint8Array, _opts: ConvertOptions): Promise<ConverterOutput> {
  const { getDocumentProxy } = await loadPdfjs();
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes), {
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      verbosity: 0,
      stopAtErrors: false,
    } as never);
  } catch (err) {
    const name = (err as { name?: string }).name;
    if (name === "PasswordException") throw new Error("the PDF is password-protected");
    throw new Error(`cannot open PDF: ${(err as Error).message}`);
  }
  const warnings: string[] = [];
  try {
    const pages: { frags: Frag[]; width: number }[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items = (content.items as unknown[]).filter((i): i is TextItem => typeof (i as TextItem).str === "string");
      pages.push({ frags: toFrags(items, viewport.transform as number[]), width: viewport.width });
      page.cleanup();
    }
    const forms = pages.map((pg) => formContent(toWords(pg.frags), pg.width));
    let markdown: string;
    if (forms.every((f) => f === null)) {
      markdown = pages.map((pg) => proseText(buildLines(pg.frags))).join("\n");
    } else {
      const chunks: string[] = [];
      pages.forEach((pg, i) => {
        const form = forms[i];
        if (form !== null && form !== undefined) {
          if (form.trim()) chunks.push(form);
        } else {
          const t = simpleText(pg.frags);
          if (t.trim()) chunks.push(t.trim());
        }
      });
      markdown = chunks.join("\n\n").trim();
    }
    if (!markdown.trim() && pdf.numPages > 0) {
      warnings.push("no text layer found (scanned PDF?); docmelt does not do OCR");
    }
    return { markdown: mergePartialNumbering(markdown), title: null, warnings };
  } finally {
    const doc = pdf as unknown as { loadingTask?: { destroy(): Promise<void> }; destroy?: () => Promise<void> };
    await (doc.loadingTask?.destroy() ?? doc.destroy?.());
  }
}
