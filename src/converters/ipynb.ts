// Jupyter notebook -> Markdown, following markitdown's IpynbConverter:
// markdown cells as-is, code cells fenced, raw cells in plain fences, outputs
// omitted. docmelt takes the code fence language from the notebook metadata
// (markitdown always writes "python").

import { decodeText } from "../util/text";
import type { ConvertOptions, ConverterOutput } from "../types";

interface Cell {
  cell_type?: string;
  source?: string | string[];
}

const joinSource = (s: string | string[] | undefined) => (Array.isArray(s) ? s.join("") : s ?? "");

export async function convertIpynb(bytes: Uint8Array, opts: ConvertOptions): Promise<ConverterOutput> {
  const text = decodeText(bytes, opts.charset).text.replace(/^﻿+/, "");
  let nb: { cells?: Cell[]; metadata?: Record<string, unknown> };
  try {
    nb = JSON.parse(text);
  } catch (err) {
    throw new Error(`Error converting .ipynb file: ${(err as Error).message}`);
  }
  const meta = (nb.metadata ?? {}) as {
    title?: string;
    language_info?: { name?: string };
    kernelspec?: { language?: string };
  };
  const lang = (meta.language_info?.name || meta.kernelspec?.language || "python").toString().toLowerCase();
  const out: string[] = [];
  let title: string | null = null;
  for (const cell of nb.cells ?? []) {
    const src = joinSource(cell.source);
    if (cell.cell_type === "markdown") {
      out.push(src);
      if (title === null) {
        const lines = Array.isArray(cell.source) ? cell.source : src.split(/(?<=\n)/);
        for (const line of lines) {
          if (line.startsWith("# ")) {
            title = line.slice(2).trim();
            break;
          }
        }
      }
    } else if (cell.cell_type === "code") {
      out.push("```" + lang + "\n" + src + "\n```");
    } else if (cell.cell_type === "raw") {
      out.push("```\n" + src + "\n```");
    }
  }
  if (typeof meta.title === "string") title = meta.title;
  return { markdown: out.join("\n\n"), title };
}
