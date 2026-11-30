// A small ZIP reader: parses the central directory once and inflates entries
// on demand, with limits that stop zip bombs before they use memory.

import { inflateRawSync } from "node:zlib";
import { Inflate } from "fflate";

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  localOffset: number;
  isDirectory: boolean;
}

export interface ZipLimits {
  /** Maximum bytes inflated across all entries read from this archive. */
  maxTotalBytes: number;
  /** Maximum entries listed. */
  maxEntries: number;
  /**
   * Counter shared by every archive opened during one conversion, so nested
   * archives cannot each spend a fresh budget.
   */
  shared?: { inflated: number };
}

export const MAX_INFLATED_BYTES = 256 * 1024 * 1024;

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxTotalBytes: MAX_INFLATED_BYTES,
  maxEntries: 50000,
};

/** Limits for an archive opened during a conversion that carries a shared budget. */
export function zipLimits(shared?: { inflated: number }): ZipLimits {
  return { ...DEFAULT_ZIP_LIMITS, shared };
}

export class ZipError extends Error {}

const cp437 =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

function decodeName(bytes: Uint8Array, utf8: boolean): string {
  if (utf8) return new TextDecoder("utf-8").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    let s = "";
    for (const b of bytes) s += b < 0x80 ? String.fromCharCode(b) : cp437[b - 0x80];
    return s;
  }
}

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05) && (bytes[3] === 0x04 || bytes[3] === 0x06);
}

export class ZipArchive {
  readonly entries: ZipEntry[] = [];
  private readonly byName = new Map<string, ZipEntry>();
  private readonly byLowerName = new Map<string, ZipEntry>();
  private readonly counter: { inflated: number };

  constructor(
    private readonly data: Uint8Array,
    private readonly limits: ZipLimits = DEFAULT_ZIP_LIMITS,
  ) {
    this.counter = limits.shared ?? { inflated: 0 };
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const eocd = this.findEocd(view);
    let count = view.getUint16(eocd + 10, true);
    let cdOffset = view.getUint32(eocd + 16, true);
    // ZIP64 end of central directory locator sits right before the EOCD record.
    if ((count === 0xffff || cdOffset === 0xffffffff) && eocd >= 20 && view.getUint32(eocd - 20, true) === 0x07064b50) {
      const z64 = Number(view.getBigUint64(eocd - 12, true));
      if (z64 + 56 <= data.length && view.getUint32(z64, true) === 0x06064b50) {
        count = Number(view.getBigUint64(z64 + 32, true));
        cdOffset = Number(view.getBigUint64(z64 + 48, true));
      }
    }
    if (count > limits.maxEntries) throw new ZipError(`archive lists ${count} entries (limit ${limits.maxEntries})`);
    let p = cdOffset;
    for (let i = 0; i < count; i++) {
      if (p + 46 > data.length || view.getUint32(p, true) !== 0x02014b50) throw new ZipError("corrupt central directory");
      const flags = view.getUint16(p + 8, true);
      const method = view.getUint16(p + 10, true);
      let compressedSize = view.getUint32(p + 20, true);
      let size = view.getUint32(p + 24, true);
      const nameLen = view.getUint16(p + 28, true);
      const extraLen = view.getUint16(p + 30, true);
      const commentLen = view.getUint16(p + 32, true);
      let localOffset = view.getUint32(p + 42, true);
      const name = decodeName(data.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0);
      // ZIP64 extended information extra field
      let e = p + 46 + nameLen;
      const eEnd = e + extraLen;
      while (e + 4 <= eEnd) {
        const id = view.getUint16(e, true);
        const len = view.getUint16(e + 2, true);
        if (id === 0x0001) {
          let q = e + 4;
          if (size === 0xffffffff && q + 8 <= e + 4 + len) { size = Number(view.getBigUint64(q, true)); q += 8; }
          if (compressedSize === 0xffffffff && q + 8 <= e + 4 + len) { compressedSize = Number(view.getBigUint64(q, true)); q += 8; }
          if (localOffset === 0xffffffff && q + 8 <= e + 4 + len) { localOffset = Number(view.getBigUint64(q, true)); q += 8; }
        }
        e += 4 + len;
      }
      const entry: ZipEntry = { name, method, flags, compressedSize, size, localOffset, isDirectory: name.endsWith("/") };
      this.entries.push(entry);
      if (!this.byName.has(name)) this.byName.set(name, entry);
      const lower = name.toLowerCase();
      if (!this.byLowerName.has(lower)) this.byLowerName.set(lower, entry);
      p += 46 + nameLen + extraLen + commentLen;
    }
  }

  private findEocd(view: DataView): number {
    const min = Math.max(0, this.data.length - 65557);
    for (let i = this.data.length - 22; i >= min; i--) {
      if (view.getUint32(i, true) === 0x06054b50) return i;
    }
    throw new ZipError("not a zip archive (no end of central directory)");
  }

  /** Find an entry by exact name, falling back to a case-insensitive match. */
  find(name: string): ZipEntry | undefined {
    const n = name.replace(/^\/+/, "");
    return this.byName.get(n) ?? this.byLowerName.get(n.toLowerCase());
  }

  /** Sum of the uncompressed sizes the archive declares. */
  declaredSize(): number {
    return this.entries.reduce((n, e) => n + e.size, 0);
  }

  has(name: string): boolean {
    return this.find(name) !== undefined;
  }

  read(nameOrEntry: string | ZipEntry): Uint8Array {
    const entry = typeof nameOrEntry === "string" ? this.find(nameOrEntry) : nameOrEntry;
    if (!entry) throw new ZipError(`missing archive entry: ${nameOrEntry}`);
    if (entry.flags & 0x1) throw new ZipError(`encrypted archive entry: ${entry.name}`);
    const view = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
    const lo = entry.localOffset;
    if (lo + 30 > this.data.length || view.getUint32(lo, true) !== 0x04034b50) throw new ZipError(`corrupt local header: ${entry.name}`);
    const start = lo + 30 + view.getUint16(lo + 26, true) + view.getUint16(lo + 28, true);
    const comp = this.data.subarray(start, start + entry.compressedSize);
    const budget = this.limits.maxTotalBytes - this.counter.inflated;
    if (entry.method === 0) {
      if (comp.length > budget) throw new ZipError("archive expands beyond the size limit");
      this.counter.inflated += comp.length;
      return comp;
    }
    if (entry.method !== 8) throw new ZipError(`unsupported compression method ${entry.method}: ${entry.name}`);
    // Native zlib is several times faster than fflate here; maxOutputLength
    // keeps the zip-bomb guard (it throws instead of allocating past the budget).
    try {
      const out = inflateRawSync(comp, { maxOutputLength: Math.max(1, budget) });
      if (out.length > budget) throw new ZipError("archive expands beyond the size limit");
      this.counter.inflated += out.length;
      return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    } catch (err) {
      if (err instanceof ZipError || (err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" || err instanceof RangeError) {
        throw new ZipError("archive expands beyond the size limit");
      }
      // Fall through to fflate for streams native zlib rejects (e.g. missing end marker).
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    let overflow = false;
    const inflater = new Inflate((chunk) => {
      total += chunk.length;
      if (total > budget) {
        overflow = true;
        throw new ZipError("archive expands beyond the size limit");
      }
      chunks.push(chunk);
    });
    try {
      inflater.push(comp, true);
    } catch (err) {
      if (overflow || err instanceof ZipError) throw new ZipError("archive expands beyond the size limit");
      throw new ZipError(`cannot inflate ${entry.name}: ${(err as Error).message}`);
    }
    this.counter.inflated += total;
    if (chunks.length === 1) return chunks[0]!;
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }

  readText(name: string): string {
    const bytes = this.read(name);
    let start = 0;
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
    return new TextDecoder("utf-8").decode(bytes.subarray(start));
  }

  tryReadText(name: string): string | undefined {
    return this.has(name) ? this.readText(name) : undefined;
  }
}

/** Resolve a relationship target against the folder of the part that owns it. */
export function resolvePartPath(baseDir: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (baseDir ? baseDir.split("/") : []).concat(target.split("/"));
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.join("/");
}

export function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export function relsPathFor(partPath: string): string {
  const dir = dirOf(partPath);
  const base = partPath.slice(dir.length ? dir.length + 1 : 0);
  return (dir ? dir + "/" : "") + "_rels/" + base + ".rels";
}
