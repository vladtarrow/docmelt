// Text helpers shared by the converters.

const utf8Strict = new TextDecoder("utf-8", { fatal: true });
const utf8Loose = new TextDecoder("utf-8");

/** Windows-1251 (Cyrillic) upper half; Bun's TextDecoder does not ship it. */
const CP1251_HIGH =
  "ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—\u0098™љ›њќћџ ЎўЈ¤Ґ¦§Ё©Є«¬­®Ї°±Ііґµ¶·ё№є»јЅѕї" +
  "АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюя";

function decodeCp1251(bytes: Uint8Array): string {
  let out = "";
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const end = Math.min(bytes.length, i + CHUNK);
    let part = "";
    for (let j = i; j < end; j++) {
      const b = bytes[j]!;
      part += b < 0x80 ? String.fromCharCode(b) : CP1251_HIGH[b - 0x80]!;
    }
    out += part;
  }
  return out;
}

/** Guess between Windows-1251 and Windows-1252 for bytes that are not UTF-8. */
function looksCyrillic(bytes: Uint8Array): boolean {
  let high = 0;
  let cyr = 0;
  for (let i = 0; i < bytes.length && i < 1 << 20; i++) {
    const b = bytes[i]!;
    if (b >= 0x80) {
      high++;
      if (b >= 0xc0 || b === 0xa8 || b === 0xb8) cyr++;
    }
  }
  // Cyrillic text in 1251 is dominated by 0xC0-0xFF; Western text in 1252 uses
  // a mix of accented letters and punctuation with far fewer high bytes.
  return high > 8 && cyr / high > 0.85;
}

export interface DecodedText {
  text: string;
  encoding: string;
}

/**
 * Decode bytes to a string: BOM first, then an explicit charset, then strict
 * UTF-8, then a single-byte fallback (Windows-1251 for Cyrillic-looking bytes,
 * otherwise Windows-1252). Never throws on bad input.
 */
export function decodeText(bytes: Uint8Array, charset?: string): DecodedText {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: utf8Loose.decode(bytes.subarray(3)), encoding: "utf-8" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be" };
  }
  if (charset) {
    const cs = charset.trim().toLowerCase();
    if (cs === "windows-1251" || cs === "cp1251") return { text: decodeCp1251(bytes), encoding: "windows-1251" };
    try {
      return { text: new TextDecoder(cs as ConstructorParameters<typeof TextDecoder>[0]).decode(bytes), encoding: cs };
    } catch {
      // Unknown to this runtime (e.g. windows-1250): detect instead of failing.
    }
  }
  try {
    return { text: utf8Strict.decode(bytes), encoding: "utf-8" };
  } catch {
    if (looksCyrillic(bytes)) return { text: decodeCp1251(bytes), encoding: "windows-1251" };
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
  }
}

/** True when the bytes look like text (no NULs in the first block, decodes as UTF-8 or a BOM). */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true;
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return true;
  const n = Math.min(bytes.length, 8192);
  let control = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i]!;
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) control++;
  }
  return control / n < 0.02;
}

/**
 * markitdown's final normalization: strip trailing whitespace from every line
 * and collapse three or more newlines into two.
 */
export function normalizeOutput(md: string): string {
  const lines = md.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) lines[i] = rstripPy(lines[i]!);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

// Python's str.strip()/rstrip() with no arguments remove Unicode whitespace.
const PY_WS = "\\s\\x1c-\\x1f\\x85";
const RE_PY_LSTRIP = new RegExp(`^[${PY_WS}]+`, "u");
const RE_PY_RSTRIP = new RegExp(`[${PY_WS}]+$`, "u");

export function rstripPy(s: string): string {
  return s.replace(RE_PY_RSTRIP, "");
}
export function lstripPy(s: string): string {
  return s.replace(RE_PY_LSTRIP, "");
}
export function stripPy(s: string): string {
  return rstripPy(lstripPy(s));
}

/** Strip only the given characters from both ends (Python's str.strip(chars)). */
export function stripChars(s: string, chars: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && chars.includes(s[a]!)) a++;
  while (b > a && chars.includes(s[b - 1]!)) b--;
  return s.slice(a, b);
}
export function lstripChars(s: string, chars: string): string {
  let a = 0;
  while (a < s.length && chars.includes(s[a]!)) a++;
  return s.slice(a);
}
export function rstripChars(s: string, chars: string): string {
  let b = s.length;
  while (b > 0 && chars.includes(s[b - 1]!)) b--;
  return s.slice(0, b);
}

/** Python's repr() of a float ("120.0", "0.125", "1e-05"). */
export function pyFloatRepr(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const [mant, expStr] = x.toExponential().split("e") as [string, string];
  const neg = mant.startsWith("-");
  const digits = mant.replace("-", "").replace(".", "");
  const decpt = parseInt(expStr, 10) + 1;
  let out: string;
  if (decpt > -4 && decpt <= 16) {
    if (decpt <= 0) out = "0." + "0".repeat(-decpt) + digits;
    else if (decpt >= digits.length) out = digits + "0".repeat(decpt - digits.length) + ".0";
    else out = digits.slice(0, decpt) + "." + digits.slice(decpt);
  } else {
    const m = digits.length > 1 ? digits[0] + "." + digits.slice(1) : digits;
    const e = decpt - 1;
    out = m + "e" + (e < 0 ? "-" : "+") + String(Math.abs(e)).padStart(2, "0");
  }
  return (neg ? "-" : "") + out;
}

/** Python's str() of a number that may be an int or a float. */
export function pyNumberStr(x: number, isInt: boolean): string {
  return isInt ? String(Math.trunc(x)) : pyFloatRepr(x);
}

/** A Markdown code fence long enough not to collide with backtick runs in `body`. */
export function fence(body: string, lang = ""): string {
  let longest = 0;
  const re = /`+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) longest = Math.max(longest, m[0].length);
  const ticks = "`".repeat(Math.max(3, longest + 1));
  const trimmed = body.replace(/\s+$/, "");
  return `${ticks}${lang}\n${trimmed}\n${ticks}`;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

/** Escape a value for a Markdown table cell: pipes and line breaks. */
export function escapeTableCell(value: string): string {
  if (!/[|\r\n]/.test(value)) return value;
  return value
    .replace(/(?<!\\)(\\*)\|/g, (_m, bs: string) => bs + bs + "\\|")
    .replace(/\r\n|\n|\r/g, " ");
}
