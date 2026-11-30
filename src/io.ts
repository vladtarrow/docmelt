// Reading inputs: local files, stdin, http(s) URLs, file: and data: URIs.

import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import pkg from "../package.json" with { type: "json" };

export const VERSION: string = pkg.version;
export const USER_AGENT = `docmelt/${VERSION} (+https://github.com/vladtarrow/docmelt)`;

export interface LoadedInput {
  bytes: Uint8Array;
  /** Name shown in output headers: the path or URL as given. */
  source: string;
  /** Final URL for remote inputs. */
  url?: string;
  mimeType?: string;
  charset?: string;
}

export interface LoadOptions {
  /** Maximum input size in bytes (default: 256 MB for downloads, unlimited for files). */
  maxBytes?: number;
  /** Allow http(s) downloads. */
  allowFetch?: boolean;
  /** When set, local paths must resolve inside this directory. */
  root?: string;
  timeoutMs?: number;
}

export const DEFAULT_DOWNLOAD_LIMIT = 256 * 1024 * 1024;

/** A short, human message for an I/O or conversion error. */
export function describeError(err: unknown): string {
  const e = err as NodeJS.ErrnoException;
  if (e?.code === "ENOENT") return "no such file or folder";
  if (e?.code === "EACCES" || e?.code === "EPERM") return "permission denied";
  if (e?.code === "EISDIR") return "is a folder, not a file";
  return (e?.message ?? String(err)).replace(/^ConversionError: /, "");
}

export function isUrl(s: string): boolean {
  return /^https?:\/\//i.test(s);
}

function insideRoot(path: string, root: string): boolean {
  const real = (p: string) => {
    try {
      return realpathSync.native(p);
    } catch {
      return resolve(p);
    }
  };
  const r = real(root);
  const p = real(path);
  const norm = (x: string) => (process.platform === "win32" ? x.toLowerCase() : x);
  return norm(p) === norm(r) || norm(p).startsWith(norm(r.endsWith(sep) ? r : r + sep));
}

export async function readStdin(): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const buf = Buffer.concat(chunks);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

async function fetchUrl(url: string, opts: LoadOptions): Promise<LoadedInput> {
  const limit = opts.maxBytes ?? DEFAULT_DOWNLOAD_LIMIT;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 60_000);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > limit) throw new Error(`download is larger than the ${Math.round(limit / 1048576)} MB limit`);
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > limit) {
          await reader.cancel();
          throw new Error(`download is larger than the ${Math.round(limit / 1048576)} MB limit`);
        }
        chunks.push(value);
      }
    }
    const bytes = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) {
      bytes.set(c, o);
      o += c.length;
    }
    const ct = res.headers.get("content-type") ?? undefined;
    const charset = ct ? /charset\s*=\s*"?([^";\s]+)/i.exec(ct)?.[1] : undefined;
    return { bytes, source: url, url: res.url || url, mimeType: ct, charset };
  } catch (err) {
    if ((err as Error).name === "AbortError") throw new Error("download timed out");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function decodeDataUri(uri: string): LoadedInput {
  const m = /^data:([^,]*?)(;base64)?,(.*)$/is.exec(uri);
  if (!m) throw new Error("malformed data: URI");
  const mime = m[1] || "text/plain";
  const bytes = m[2] ? Buffer.from(m[3]!, "base64") : Buffer.from(decodeURIComponent(m[3]!), "utf8");
  return { bytes: new Uint8Array(bytes), source: "data-uri", mimeType: mime };
}

/** Load a path, URL, file: URI or data: URI. */
export async function loadInput(spec: string, opts: LoadOptions = {}): Promise<LoadedInput> {
  if (isUrl(spec)) {
    if (opts.allowFetch === false) throw new Error("fetching URLs is disabled");
    return fetchUrl(spec, opts);
  }
  if (/^data:/i.test(spec)) return decodeDataUri(spec);
  let path = spec;
  if (/^file:/i.test(spec)) path = fileURLToPath(spec);
  if (opts.root && !insideRoot(path, opts.root)) throw new Error(`access denied: ${spec} is outside ${opts.root}`);
  const st = await stat(path);
  if (st.isDirectory()) throw new Error(`${spec} is a directory`);
  if (opts.maxBytes !== undefined && st.size > opts.maxBytes) {
    throw new Error(`file is larger than the ${Math.round(opts.maxBytes / 1048576)} MB limit`);
  }
  const buf = await readFile(path);
  return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), source: spec };
}
