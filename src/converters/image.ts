// Images -> metadata lines. markitdown shells out to exiftool for this (and
// returns nothing when exiftool is missing); docmelt reads the common fields
// itself. Field names and order follow markitdown's list (ImageSize, Title,
// Caption, Description, Keywords, Artist, Author, DateTimeOriginal,
// CreateDate, GPSPosition), followed by a few extras. No OCR or captioning.

import { inflateSync } from "fflate";
import type { ConvertOptions, ConverterOutput } from "../types";

type Meta = Map<string, string>;

const latin1 = new TextDecoder("latin1");
const utf8 = new TextDecoder("utf-8");

function setOnce(meta: Meta, key: string, value: string | undefined | null) {
  const v = value?.replace(/\0+$/, "").trim();
  if (v && !meta.has(key)) meta.set(key, v);
}

// ---------------------------------------------------------------- TIFF / EXIF

interface IfdEntry {
  tag: number;
  type: number;
  count: number;
  valueOffset: number;
}

function readTiff(buf: Uint8Array, meta: Meta) {
  if (buf.length < 8) return;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const le = buf[0] === 0x49 && buf[1] === 0x49;
  if (!le && !(buf[0] === 0x4d && buf[1] === 0x4d)) return;
  const u16 = (o: number) => view.getUint16(o, le);
  const u32 = (o: number) => view.getUint32(o, le);
  const typeSize: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

  const readIfd = (offset: number): IfdEntry[] => {
    if (offset <= 0 || offset + 2 > buf.length) return [];
    const n = u16(offset);
    const out: IfdEntry[] = [];
    for (let i = 0; i < n && offset + 2 + i * 12 + 12 <= buf.length; i++) {
      const p = offset + 2 + i * 12;
      const type = u16(p + 2);
      const count = u32(p + 4);
      const size = (typeSize[type] ?? 1) * count;
      out.push({ tag: u16(p), type, count, valueOffset: size <= 4 ? p + 8 : u32(p + 8) });
    }
    return out;
  };
  const bytesOf = (e: IfdEntry) => {
    const size = (typeSize[e.type] ?? 1) * e.count;
    if (e.valueOffset + size > buf.length) return new Uint8Array();
    return buf.subarray(e.valueOffset, e.valueOffset + size);
  };
  const ascii = (e: IfdEntry) => {
    const b = bytesOf(e);
    try {
      return utf8.decode(b).replace(/\0.*$/s, "");
    } catch {
      return latin1.decode(b).replace(/\0.*$/s, "");
    }
  };
  const ucs2 = (e: IfdEntry) => new TextDecoder("utf-16le").decode(bytesOf(e)).replace(/\0.*$/s, "");
  const num = (e: IfdEntry, i = 0): number => {
    const o = e.valueOffset + i * (typeSize[e.type] ?? 1);
    if (o + (typeSize[e.type] ?? 1) > buf.length) return NaN;
    switch (e.type) {
      case 1:
      case 7:
        return buf[o]!;
      case 3:
        return u16(o);
      case 4:
        return u32(o);
      case 9:
        return view.getInt32(o, le);
      case 5:
        return u32(o) / (u32(o + 4) || 1);
      case 10:
        return view.getInt32(o, le) / (view.getInt32(o + 4, le) || 1);
      default:
        return NaN;
    }
  };

  const ifd0 = readIfd(u32(4));
  let width: number | undefined;
  let height: number | undefined;
  let exifPtr = 0;
  let gpsPtr = 0;
  for (const e of ifd0) {
    switch (e.tag) {
      case 0x0100: width = num(e); break;
      case 0x0101: height = num(e); break;
      case 0x010e: setOnce(meta, "Description", ascii(e)); break;
      case 0x010f: setOnce(meta, "Make", ascii(e)); break;
      case 0x0110: setOnce(meta, "Model", ascii(e)); break;
      case 0x0131: setOnce(meta, "Software", ascii(e)); break;
      case 0x013b: setOnce(meta, "Artist", ascii(e)); break;
      case 0x8298: setOnce(meta, "Copyright", ascii(e)); break;
      case 0x8769: exifPtr = num(e); break;
      case 0x8825: gpsPtr = num(e); break;
      case 0x9c9b: setOnce(meta, "Title", ucs2(e)); break;
      case 0x9c9c: setOnce(meta, "Comment", ucs2(e)); break;
      case 0x9c9d: setOnce(meta, "Author", ucs2(e)); break;
      case 0x9c9e: setOnce(meta, "Keywords", ucs2(e).split(";").map((s) => s.trim()).filter(Boolean).join(", ")); break;
    }
  }
  for (const e of readIfd(exifPtr)) {
    if (e.tag === 0x9003) setOnce(meta, "DateTimeOriginal", ascii(e));
    else if (e.tag === 0x9004) setOnce(meta, "CreateDate", ascii(e));
    else if (e.tag === 0xa002) width ??= num(e);
    else if (e.tag === 0xa003) height ??= num(e);
  }
  const gps = new Map<number, IfdEntry>();
  for (const e of readIfd(gpsPtr)) gps.set(e.tag, e);
  const coord = (valTag: number, refTag: number): string | null => {
    const v = gps.get(valTag);
    const r = gps.get(refTag);
    if (!v || v.count < 3) return null;
    let d = num(v, 0);
    let m = num(v, 1);
    let s = num(v, 2);
    if (![d, m, s].every(Number.isFinite)) return null;
    // Normalise like exiftool: fold fractional degrees/minutes into seconds.
    const total = d + m / 60 + s / 3600;
    d = Math.floor(total);
    m = Math.floor((total - d) * 60);
    s = (total - d - m / 60) * 3600;
    if (s >= 59.995) { s = 0; m += 1; }
    if (m >= 60) { m -= 60; d += 1; }
    const ref = r ? ascii(r).trim() : "";
    return `${d} deg ${m}' ${s.toFixed(2)}"${ref ? " " + ref : ""}`;
  };
  const lat = coord(2, 1);
  const lon = coord(4, 3);
  if (lat && lon) setOnce(meta, "GPSPosition", `${lat}, ${lon}`);
  if (width && height && !meta.has("ImageSize")) meta.set("ImageSize", `${width}x${height}`);
}

// ---------------------------------------------------------------- XMP

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(+d))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

function readXmp(xml: string, meta: Meta) {
  const items = (tag: string): string[] => {
    const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml);
    if (!m) {
      const attrMatch = new RegExp(`\\b${tag}="([^"]*)"`).exec(xml);
      return attrMatch ? [decodeEntities(attrMatch[1]!)] : [];
    }
    const li = [...m[1]!.matchAll(/<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/g)].map((x) => decodeEntities(x[1]!.trim()));
    return li.length ? li : [decodeEntities(m[1]!.replace(/<[^>]+>/g, "").trim())];
  };
  setOnce(meta, "Title", items("dc:title")[0]);
  setOnce(meta, "Description", items("dc:description")[0]);
  setOnce(meta, "Keywords", items("dc:subject").join(", "));
  setOnce(meta, "Author", items("dc:creator").join(", "));
  setOnce(meta, "Caption", items("photoshop:Headline")[0]);
  setOnce(meta, "CreateDate", items("xmp:CreateDate")[0]);
}

// ---------------------------------------------------------------- containers

function readPng(b: Uint8Array, meta: Meta) {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 8;
  while (p + 8 <= b.length) {
    const len = view.getUint32(p);
    const type = latin1.decode(b.subarray(p + 4, p + 8));
    const data = b.subarray(p + 8, Math.min(b.length, p + 8 + len));
    if (type === "IHDR" && data.length >= 8) meta.set("ImageSize", `${view.getUint32(p + 8)}x${view.getUint32(p + 12)}`);
    else if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
      const z = data.indexOf(0);
      if (z > 0) {
        const key = latin1.decode(data.subarray(0, z));
        let text = "";
        try {
          if (type === "tEXt") text = latin1.decode(data.subarray(z + 1));
          else if (type === "zTXt") text = latin1.decode(inflateSync(data.subarray(z + 2)));
          else {
            const compressed = data[z + 1] === 1;
            let q = z + 3;
            q = data.indexOf(0, q) + 1; // language tag
            q = data.indexOf(0, q) + 1; // translated keyword
            const raw = data.subarray(q);
            text = utf8.decode(compressed ? inflateSync(raw) : raw);
          }
        } catch {
          text = "";
        }
        if (key === "XML:com.adobe.xmp") readXmp(text, meta);
        else if (["Title", "Author", "Description", "Comment", "Copyright", "Software"].includes(key)) setOnce(meta, key, text);
        else if (key === "Keywords") setOnce(meta, "Keywords", text);
        else if (key === "Creation Time") setOnce(meta, "CreateDate", text);
      }
    } else if (type === "eXIf") readTiff(data, meta);
    else if (type === "IEND") break;
    p += 12 + len;
  }
}

function readJpeg(b: Uint8Array, meta: Meta) {
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) {
      p++;
      continue;
    }
    const marker = b[p + 1]!;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const len = (b[p + 2]! << 8) | b[p + 3]!;
    const seg = b.subarray(p + 4, Math.min(b.length, p + 2 + len));
    if (marker === 0xe1) {
      if (latin1.decode(seg.subarray(0, 6)) === "Exif\0\0") readTiff(seg.subarray(6), meta);
      else {
        const head = latin1.decode(seg.subarray(0, 29));
        if (head.startsWith("http://ns.adobe.com/xap/1.0/")) readXmp(utf8.decode(seg.subarray(seg.indexOf(0) + 1)), meta);
      }
    } else if (marker === 0xfe) setOnce(meta, "Comment", utf8.decode(seg));
    else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && seg.length >= 5) {
      meta.set("ImageSize", `${(seg[3]! << 8) | seg[4]!}x${(seg[1]! << 8) | seg[2]!}`);
    }
    p += 2 + len;
  }
}

function readWebp(b: Uint8Array, meta: Meta) {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 12;
  while (p + 8 <= b.length) {
    const type = latin1.decode(b.subarray(p, p + 4));
    const len = view.getUint32(p + 4, true);
    const d = p + 8;
    if (type === "VP8X" && len >= 10) {
      const w = 1 + (b[d + 4]! | (b[d + 5]! << 8) | (b[d + 6]! << 16));
      const h = 1 + (b[d + 7]! | (b[d + 8]! << 8) | (b[d + 9]! << 16));
      meta.set("ImageSize", `${w}x${h}`);
    } else if (type === "VP8 " && len >= 10 && !meta.has("ImageSize")) {
      meta.set("ImageSize", `${view.getUint16(d + 6, true) & 0x3fff}x${view.getUint16(d + 8, true) & 0x3fff}`);
    } else if (type === "VP8L" && len >= 5 && !meta.has("ImageSize")) {
      const bits = view.getUint32(d + 1, true);
      meta.set("ImageSize", `${(bits & 0x3fff) + 1}x${((bits >> 14) & 0x3fff) + 1}`);
    } else if (type === "EXIF") {
      const seg = b.subarray(d, d + len);
      readTiff(latin1.decode(seg.subarray(0, 6)) === "Exif\0\0" ? seg.subarray(6) : seg, meta);
    } else if (type === "XMP ") readXmp(utf8.decode(b.subarray(d, d + len)), meta);
    p = d + len + (len & 1);
  }
}

export function imageKind(b: Uint8Array): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 6 && latin1.decode(b.subarray(0, 6)).match(/^GIF8[79]a$/)) return "gif";
  if (b.length >= 12 && latin1.decode(b.subarray(0, 4)) === "RIFF" && latin1.decode(b.subarray(8, 12)) === "WEBP") return "webp";
  if (b.length >= 26 && b[0] === 0x42 && b[1] === 0x4d) return "bmp";
  if (b.length >= 8 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a))) return "tiff";
  return null;
}

const ORDER = ["ImageSize", "Title", "Caption", "Description", "Keywords", "Artist", "Author", "DateTimeOriginal", "CreateDate", "GPSPosition", "Make", "Model", "Software", "Copyright", "Comment"];

export function imageMetadata(b: Uint8Array): Meta {
  const meta: Meta = new Map();
  const kind = imageKind(b);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (kind === "png") readPng(b, meta);
    else if (kind === "jpeg") readJpeg(b, meta);
    else if (kind === "gif") meta.set("ImageSize", `${view.getUint16(6, true)}x${view.getUint16(8, true)}`);
    else if (kind === "webp") readWebp(b, meta);
    else if (kind === "bmp") meta.set("ImageSize", `${Math.abs(view.getInt32(18, true))}x${Math.abs(view.getInt32(22, true))}`);
    else if (kind === "tiff") readTiff(b, meta);
  } catch {
    // Truncated or odd files: keep whatever was read before the error.
  }
  return meta;
}

export async function convertImage(bytes: Uint8Array, _opts: ConvertOptions): Promise<ConverterOutput> {
  const meta = imageMetadata(bytes);
  let md = "";
  for (const key of ORDER) if (meta.has(key)) md += `${key}: ${meta.get(key)}\n`;
  return { markdown: md, title: meta.get("Title") ?? null };
}
