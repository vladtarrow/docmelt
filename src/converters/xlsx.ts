// XLSX -> Markdown: one "## Sheet" heading and one table per sheet, laid out
// like markitdown's XlsxConverter (pandas.read_excel -> to_html -> markdownify).
// Values are formatted the way pandas prints them: integer columns as ints,
// float columns with a shared number of decimals, date columns as ISO dates.
// Deliberate differences: empty cells stay empty instead of "NaN", error cells
// show their code (#DIV/0!), "|" inside a cell is escaped so the table stays
// intact, and Excel's _xHHHH_ escapes are decoded.

import { Parser } from "htmlparser2";
import { stripPy } from "../util/text";
import { ZipArchive, zipLimits } from "../util/zip";
import { attr, child, childrenNamed, localName, parseXml, readRels, rootElement } from "../util/xml";
import type { ConvertOptions, ConverterOutput } from "../types";

interface DateValue {
  kind: "date";
  y: number; mo: number; d: number; h: number; mi: number; s: number; us: number;
}
interface TimeValue {
  kind: "time";
  h: number; mi: number; s: number; us: number;
}
interface ErrorValue {
  kind: "error";
  code: string;
}
type Cell = string | number | boolean | DateValue | TimeValue | ErrorValue | null;

const BUILTIN_DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** openpyxl's is_date_format */
export function isDateFormat(fmt: string | undefined): boolean {
  if (!fmt) return false;
  let f = fmt.split(";")[0]!;
  f = f.replace(/\[(?!hh?\]|mm?\]|ss?\])[^\]]*\]|"[^"]*"|\\./g, "");
  return /(?<![_\\])[dmhysDMHYS]/.test(f);
}

const unescapeX = (s: string) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));

function readSharedStrings(xml: string | undefined): string[] {
  const out: string[] = [];
  if (!xml) return out;
  let inSi = false;
  let inT = false;
  let rph = 0;
  let buf = "";
  const p = new Parser(
    {
      onopentag(name) {
        const n = localName(name);
        if (n === "si") {
          inSi = true;
          buf = "";
        } else if (n === "rPh") rph++;
        else if (n === "t") inT = true;
      },
      ontext(text) {
        if (inSi && inT && rph === 0) buf += text;
      },
      onclosetag(name) {
        const n = localName(name);
        if (n === "si") {
          out.push(unescapeX(buf));
          inSi = false;
        } else if (n === "rPh") rph--;
        else if (n === "t") inT = false;
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  p.write(xml);
  p.end();
  return out;
}

function readDateStyles(xml: string | undefined): boolean[] {
  if (!xml) return [];
  const root = rootElement(parseXml(xml));
  const custom = new Map<number, string>();
  for (const nf of childrenNamed(child(root, "numFmts"), "numFmt")) {
    custom.set(parseInt(attr(nf, "numFmtId") ?? "-1", 10), attr(nf, "formatCode") ?? "");
  }
  return childrenNamed(child(root, "cellXfs"), "xf").map((xf) => {
    const id = parseInt(attr(xf, "numFmtId") ?? "0", 10);
    if (custom.has(id)) return isDateFormat(custom.get(id));
    return BUILTIN_DATE_IDS.has(id);
  });
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c >= 65 && c <= 90) n = n * 26 + (c - 64);
    else if (c >= 97 && c <= 122) n = n * 26 + (c - 96);
    else break;
  }
  return n - 1;
}

/** openpyxl.utils.datetime.from_excel */
function fromExcel(value: number, date1904: boolean): DateValue | TimeValue {
  const day = Math.floor(value);
  const fraction = value - day;
  let ms = Math.round(fraction * 86400 * 1000);
  if (value >= 0 && value < 1 && ms < 86400000) {
    const us = (ms % 1000) * 1000;
    const total = Math.floor(ms / 1000);
    return { kind: "time", h: Math.floor(total / 3600), mi: Math.floor((total % 3600) / 60), s: total % 60, us };
  }
  let days = day;
  if (!date1904 && value > 0 && value < 60) days += 1;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const t = new Date(epoch + days * 86400000 + ms);
  ms = t.getUTCMilliseconds();
  return {
    kind: "date",
    y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(),
    h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(), us: ms * 1000,
  };
}

function parseIsoDate(v: string): Cell {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?/.exec(v);
  if (!m) return v;
  return {
    kind: "date", y: +m[1]!, mo: +m[2]!, d: +m[3]!, h: +(m[4] ?? 0), mi: +(m[5] ?? 0), s: +(m[6] ?? 0),
    us: m[7] ? Math.round(Number("0." + m[7]) * 1e6) : 0,
  };
}

function readSheet(xml: string, sst: string[], dateStyles: boolean[], date1904: boolean): Cell[][] {
  const rows: Cell[][] = [];
  let rowIdx = -1;
  let row: Cell[] = [];
  let col = 0;
  let cellType = "n";
  let cellStyle = 0;
  let v = "";
  let hasV = false;
  let inV = false;
  let inIs = false;
  let inT = false;
  let rph = 0;
  let isText = "";
  const p = new Parser(
    {
      onopentag(name, a) {
        switch (localName(name)) {
          case "row":
            rowIdx = a.r ? parseInt(a.r, 10) - 1 : rowIdx + 1;
            row = [];
            col = 0;
            break;
          case "c":
            if (a.r) col = colIndex(a.r);
            cellType = a.t ?? "n";
            cellStyle = a.s ? parseInt(a.s, 10) : 0;
            v = "";
            hasV = false;
            isText = "";
            break;
          case "v":
            inV = true;
            hasV = true;
            break;
          case "is":
            inIs = true;
            break;
          case "t":
            inT = true;
            break;
          case "rPh":
            rph++;
            break;
        }
      },
      ontext(text) {
        if (inV) v += text;
        else if (inIs && inT && rph === 0) isText += text;
      },
      onclosetag(name) {
        switch (localName(name)) {
          case "v":
            inV = false;
            break;
          case "t":
            inT = false;
            break;
          case "rPh":
            rph--;
            break;
          case "is":
            inIs = false;
            break;
          case "c": {
            let value: Cell = null;
            switch (cellType) {
              case "s":
                value = hasV ? sst[parseInt(v, 10)] ?? "" : null;
                break;
              case "inlineStr":
                value = unescapeX(isText);
                break;
              case "str":
                value = hasV ? unescapeX(v) : null;
                break;
              case "b":
                value = hasV ? v.trim() === "1" || v.trim().toLowerCase() === "true" : null;
                break;
              case "e":
                value = hasV ? { kind: "error", code: v } : null;
                break;
              case "d":
                value = hasV && v ? parseIsoDate(v) : null;
                break;
              default:
                if (hasV && v.trim() !== "") {
                  const num = Number(v);
                  value = Number.isNaN(num) ? v : dateStyles[cellStyle] && Number.isFinite(num) ? fromExcel(num, date1904) : num;
                }
            }
            if (value !== null && value !== "") row[col] = value;
            else if (value === "") row[col] = "";
            col++;
            break;
          }
          case "row":
            if (rowIdx >= 0) rows[rowIdx] = row;
            break;
        }
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  p.write(xml);
  p.end();
  return rows;
}

// ---------------------------------------------------------------- pandas-style formatting

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const fmtTime = (h: number, mi: number, s: number, us: number) => `${pad(h)}:${pad(mi)}:${pad(s)}${us ? "." + pad(us, 6) : ""}`;
const fmtDate = (v: DateValue) => `${v.y}-${pad(v.mo)}-${pad(v.d)}`;
const fmtDateTime = (v: DateValue) => `${fmtDate(v)} ${fmtTime(v.h, v.mi, v.s, v.us)}`;

function isObj<K extends string>(c: Cell, kind: K): c is Extract<Cell, { kind: K }> {
  return typeof c === "object" && c !== null && (c as { kind?: string }).kind === kind;
}

function trimZerosSingle(s: string): string {
  let t = s.replace(/0+$/, "");
  if (t.endsWith(".")) t += "0";
  return t;
}

/** pandas FloatArrayFormatter with display.precision = 6 and fixed width. */
function formatFloatColumn(values: (number | null)[]): string[] {
  const digits = 6;
  const present = values.filter((v): v is number => v !== null);
  const fixed = (v: number) => (Number.isFinite(v) ? v.toFixed(digits) : v > 0 ? "inf" : v < 0 ? "-inf" : "nan");
  let out = values.map((v) => (v === null ? "" : fixed(v)));
  const isNum = (s: string) => /^\s*[+-]?[0-9]+\.[0-9]*$/.test(s);
  const shouldTrim = (arr: string[]) => {
    const nums = arr.filter(isNum);
    return nums.length > 0 && nums.every((x) => x.endsWith("0"));
  };
  while (shouldTrim(out)) out = out.map((x) => (isNum(x) ? x.slice(0, -1) : x));
  out = out.map((x) => (isNum(x) && x.endsWith(".") ? x + "0" : x));
  const maxLen = out.reduce((m, x) => Math.max(m, x.length), 0);
  const tooLong = maxLen > digits + 6;
  const large = present.some((v) => Math.abs(v) > 1e6);
  const small = present.some((v) => Math.abs(v) < 10 ** -digits && v !== 0);
  if (small || (tooLong && large)) {
    out = values.map((v) => {
      if (v === null) return "";
      const [m, e] = v.toExponential(digits).split("e") as [string, string];
      const exp = parseInt(e, 10);
      return `${m}e${exp < 0 ? "-" : "+"}${pad(Math.abs(exp))}`;
    });
  }
  return out;
}

function objectString(c: Cell): string {
  if (c === null) return "";
  if (typeof c === "string") return c;
  if (typeof c === "boolean") return c ? "True" : "False";
  if (typeof c === "number") return Number.isInteger(c) ? String(c) : Number.isFinite(c) ? trimZerosSingle(c.toFixed(6)) : String(c);
  if (isObj(c, "date")) return fmtDateTime(c);
  if (isObj(c, "time")) return fmtTime(c.h, c.mi, c.s, c.us);
  if (isObj(c, "error")) return c.code;
  return "";
}

function formatColumn(values: Cell[]): string[] {
  const present = values.filter((v) => v !== null && !isObj(v, "error"));
  const hasMissing = present.length !== values.length;
  if (values.some((v) => isObj(v, "error"))) return values.map(objectString);
  if (present.length === 0) return values.map(() => "");
  if (present.every((v) => typeof v === "boolean")) return values.map(objectString);
  if (present.every((v) => typeof v === "number")) {
    const nums = values as (number | null)[];
    if (!hasMissing && nums.every((v) => Number.isInteger(v))) return nums.map((v) => String(v));
    return formatFloatColumn(nums);
  }
  if (present.every((v) => isObj(v, "date"))) {
    const dates = present as DateValue[];
    const datesOnly = dates.every((d) => d.h === 0 && d.mi === 0 && d.s === 0 && d.us === 0);
    return values.map((v) => (v === null ? "" : datesOnly ? fmtDate(v as DateValue) : fmtDateTime(v as DateValue)));
  }
  return values.map(objectString);
}

function headerName(c: Cell, i: number): string {
  if (c === null || c === "") return `Unnamed: ${i}`;
  return objectString(c);
}

function dedupe(names: string[]): string[] {
  const counts = new Map<string, number>();
  return names.map((name) => {
    let col = name;
    let cur = counts.get(col) ?? 0;
    while (cur > 0) {
      counts.set(col, cur + 1);
      col = `${col}.${cur}`;
      cur = counts.get(col) ?? 0;
    }
    counts.set(col, cur + 1);
    return col;
  });
}

/**
 * What pandas.to_html + markdownify do to a cell value, except that line
 * breaks and tabs become spaces (pandas prints them as a literal "\n") and
 * "|" is escaped.
 */
function cellMarkdown(s: string): string {
  if (!/[\s*_|\\]/.test(s)) return s; // plain values (most numbers) need no work
  let t = stripPy(s.replace(/\r\n|[\r\n\t]/g, " "));
  t = t.replace(/ {2}/g, "\u00a0\u00a0"); // pandas: "  " -> "&nbsp;&nbsp;"
  t = t.replace(/[\t ]+/g, " ");
  t = t.replace(/\*/g, "\\*").replace(/_/g, "\\_");
  t = stripPy(t);
  return t.replace(/(?<!\\)(\\*)\|/g, (_m, bs: string) => bs + bs + "\\|");
}

export function sheetToMarkdown(rows: Cell[][]): string {
  // pandas/openpyxl: trim trailing empty cells per row and trailing empty rows.
  const data: Cell[][] = [];
  let lastWithData = -1;
  for (let r = 0; r < rows.length; r++) {
    const row = (rows[r] ?? []).slice();
    while (row.length && (row[row.length - 1] === null || row[row.length - 1] === undefined || row[row.length - 1] === "")) row.pop();
    for (let i = 0; i < row.length; i++) if (row[i] === undefined || row[i] === "") row[i] = null;
    if (row.length) lastWithData = r;
    data.push(row);
  }
  data.length = lastWithData + 1;
  if (data.length === 0) return "|\n|  |";
  const width = Math.max(...data.map((r) => r.length));
  for (const r of data) while (r.length < width) r.push(null);
  const header = dedupe(data[0]!.map((c, i) => headerName(c, i)));
  const body = data.slice(1);
  const cols: string[][] = [];
  for (let c = 0; c < width; c++) cols.push(formatColumn(body.map((r) => r[c] ?? null)));
  const lines: string[] = [];
  const row = (cells: string[]) => "|" + cells.map((x) => " " + cellMarkdown(x) + " |").join("");
  lines.push(row(header));
  lines.push("| " + new Array(width).fill("---").join(" | ") + " |");
  for (let r = 0; r < body.length; r++) lines.push(row(cols.map((col) => col[r]!)));
  return lines.join("\n");
}

export async function convertXlsx(bytes: Uint8Array, opts: ConvertOptions): Promise<ConverterOutput> {
  const zip = new ZipArchive(bytes, zipLimits(opts.zipBudget));
  let wbPath = "xl/workbook.xml";
  for (const r of readRels(zip, "").values()) if (r.type.endsWith("/officeDocument")) wbPath = r.target;
  const wbText = zip.tryReadText(wbPath);
  if (!wbText) throw new Error("not a workbook (no xl/workbook.xml)");
  const wb = rootElement(parseXml(wbText));
  const date1904 = ["1", "true"].includes((attr(child(wb, "workbookPr"), "date1904") ?? "").toLowerCase());
  const rels = readRels(zip, wbPath);
  let sst: string[] = [];
  let dateStyles: boolean[] = [];
  for (const r of rels.values()) {
    if (r.type.endsWith("/sharedStrings")) sst = readSharedStrings(zip.tryReadText(r.target));
    else if (r.type.endsWith("/styles")) dateStyles = readDateStyles(zip.tryReadText(r.target));
  }
  let md = "";
  for (const sheet of childrenNamed(child(wb, "sheets"), "sheet")) {
    const name = attr(sheet, "name") ?? "";
    const key = Object.keys(sheet.attribs).find((k) => k.includes(":") && localName(k) === "id");
    const rel = key ? rels.get(sheet.attribs[key]!) : undefined;
    if (!rel || !rel.type.endsWith("/worksheet")) continue;
    const xml = zip.tryReadText(rel.target);
    if (xml === undefined) continue;
    const rows = readSheet(xml, sst, dateStyles, date1904);
    md += `## ${name}\n` + stripPy(sheetToMarkdown(rows)) + "\n\n";
  }
  return { markdown: stripPy(md), title: null };
}
