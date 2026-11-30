// CSV/TSV -> Markdown table, following markitdown's CsvConverter: Python csv
// module parsing (excel dialect), blank rows trimmed at the edges and right
// after the header, every row padded to the widest row, pipes escaped and line
// breaks inside a cell turned into spaces. markitdown passes TSV through as
// plain text; docmelt renders it as a table too.

import { decodeText, escapeTableCell } from "../util/text";
import type { ConvertOptions, ConverterOutput } from "../types";

const S = { StartRecord: 0, StartField: 1, InField: 2, InQuoted: 3, QuoteInQuoted: 4, EatCrnl: 5 } as const;

/**
 * Python's csv.reader (excel dialect: quotechar '"', doublequote, strict=False),
 * a transcription of the state machine in CPython's Modules/_csv.c. Lines are
 * split like io.StringIO(newline=""), and each line ends with an EOL event.
 */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let fields: string[] = [];
  let field = "";
  let state: number = S.StartRecord;
  const save = () => {
    fields.push(field);
    field = "";
  };
  const isNl = (c: string | null) => c === "\n" || c === "\r";
  const proc = (c: string | null) => {
    switch (state) {
      case S.StartRecord:
        if (c === null) return; // empty line: yields []
        if (isNl(c)) {
          state = S.EatCrnl;
          return;
        }
        state = S.StartField;
      // falls through
      case S.StartField:
        if (c === null || isNl(c)) {
          save();
          state = c === null ? S.StartRecord : S.EatCrnl;
        } else if (c === '"') state = S.InQuoted;
        else if (c === delimiter) save();
        else {
          field += c;
          state = S.InField;
        }
        return;
      case S.InField:
        if (c === null || isNl(c)) {
          save();
          state = c === null ? S.StartRecord : S.EatCrnl;
        } else if (c === delimiter) {
          save();
          state = S.StartField;
        } else field += c;
        return;
      case S.InQuoted:
        if (c === null) return;
        if (c === '"') state = S.QuoteInQuoted;
        else field += c;
        return;
      case S.QuoteInQuoted:
        if (c === '"') {
          field += c;
          state = S.InQuoted;
        } else if (c === delimiter) {
          save();
          state = S.StartField;
        } else if (c === null || isNl(c)) {
          save();
          state = c === null ? S.StartRecord : S.EatCrnl;
        } else {
          field += c;
          state = S.InField;
        }
        return;
      case S.EatCrnl:
        if (c === null) state = S.StartRecord;
        else if (!isNl(c)) {
          // CPython raises here; be lenient and start a new field instead.
          state = S.StartField;
          proc(c);
        }
        return;
    }
  };
  const lineRe = /[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g;
  let m: RegExpExecArray | null;
  while ((m = lineRe.exec(text)) && m[0] !== "") {
    const line = m[0];
    // Fast path: a complete line with no quotes splits on the delimiter.
    if (state === S.StartRecord && !line.includes('"')) {
      const body = line.replace(/\r?\n$|\r$/, "");
      rows.push(body === "" ? [] : body.split(delimiter));
      continue;
    }
    for (const c of line) proc(c);
    proc(null);
    if (state === S.StartRecord) {
      rows.push(fields);
      fields = [];
    }
  }
  if (field !== "" || state === S.InQuoted) {
    save();
    rows.push(fields);
  }
  return rows;
}

function trimOuterBlankRows(rows: string[][]): string[][] {
  let start = 0;
  while (start < rows.length && rows[start]!.length === 0) start++;
  if (start === rows.length) return [];
  const header = start;
  start++;
  while (start < rows.length && rows[start]!.length === 0) start++;
  let end = rows.length;
  while (end > start && rows[end - 1]!.length === 0) end--;
  return [rows[header]!, ...rows.slice(start, end)];
}

export function rowsToTable(input: string[][]): string {
  const rows = trimOuterBlankRows(input);
  if (!rows.length) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const padded = rows.map((r) => [...r, ...new Array(width - r.length).fill("")]);
  const line = (r: string[]) => "| " + r.map(escapeTableCell).join(" | ") + " |";
  return [line(padded[0]!), "| " + new Array(width).fill("---").join(" | ") + " |", ...padded.slice(1).map(line)].join("\n");
}

export async function convertCsv(bytes: Uint8Array, opts: ConvertOptions, delimiter = ","): Promise<ConverterOutput> {
  const text = decodeText(bytes, opts.charset).text.replace(/^﻿+/, "");
  return { markdown: rowsToTable(parseCsv(text, delimiter)), title: null };
}
