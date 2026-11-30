export type Format =
  | "docx"
  | "pptx"
  | "xlsx"
  | "pdf"
  | "html"
  | "csv"
  | "tsv"
  | "json"
  | "jsonl"
  | "xml"
  | "rss"
  | "atom"
  | "epub"
  | "ipynb"
  | "zip"
  | "image"
  | "text"
  | "markdown";

export interface ConvertOptions {
  /** Extension hint such as ".docx" (used for stdin and to override sniffing). */
  extension?: string;
  /** MIME type hint, e.g. from an HTTP Content-Type header. */
  mimeType?: string;
  /** Character set for text input; detected when omitted. */
  charset?: string;
  /** Keep image data: URIs instead of truncating them. */
  keepDataUris?: boolean;
  /** How the input was named (path or URL as given); shown in ZIP headers. */
  source?: string;
  /** The URL the bytes came from, for resolving links. */
  url?: string;
  /** Maximum nesting depth for archives inside archives. */
  maxZipDepth?: number;
  /** Internal: current archive nesting depth. */
  depth?: number;
  /** Internal: bytes inflated from archives so far in this conversion. */
  zipBudget?: { inflated: number };
}

export interface ConvertResult {
  markdown: string;
  title: string | null;
  format: Format;
  warnings: string[];
}

/** What a single converter returns before dispatch adds the format and normalizes. */
export interface ConverterOutput {
  markdown: string;
  title?: string | null;
  warnings?: string[];
}

export class UnsupportedFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedFormatError";
  }
}

export class ConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConversionError";
  }
}
