import { describe, expect, test } from "bun:test";
import { zipSync, strToU8 } from "fflate";
import { convertBytes, UnsupportedFormatError } from "../src/convert";
import { parseCsv, rowsToTable } from "../src/converters/csv";
import { isDateFormat, sheetToMarkdown } from "../src/converters/xlsx";
import { formContent, mergePartialNumbering } from "../src/converters/pdf";
import { imageMetadata } from "../src/converters/image";
import { detect } from "../src/detect";
import { decodeText, normalizeOutput, pyFloatRepr } from "../src/util/text";
import { quote, quotePathPreservingPercent, urlparse, urlunparse } from "../src/util/url";
import { ZipArchive, ZipError } from "../src/util/zip";

const enc = (s: string) => new TextEncoder().encode(s);

describe("csv (Python csv module semantics)", () => {
  test("quotes, doubled quotes, embedded newlines and blank lines", () => {
    expect(parseCsv('a,"b ""q"" c","x\ny"\r\n\r\n1,2,3\n', ",")).toEqual([["a", 'b "q" c', "x\ny"], [], ["1", "2", "3"]]);
  });
  test("text after a closing quote is kept (strict=False)", () => {
    expect(parseCsv('"ab"cd,e\n', ",")).toEqual([["abcd", "e"]]);
  });
  test("trailing delimiter makes an empty field", () => {
    expect(parseCsv("a,b,\n", ",")).toEqual([["a", "b", ""]]);
  });
  test("table pads rows, escapes pipes and flattens newlines", () => {
    expect(rowsToTable([[], ["h1", "h2"], [], ["a|b"], ["x\ny", "z", "extra"]])).toBe(
      "| h1 | h2 |  |\n| --- | --- | --- |\n| a\\|b |  |  |\n| x y | z | extra |",
    );
  });
});

describe("xlsx formatting (pandas-like)", () => {
  test("date format detection follows openpyxl", () => {
    expect(isDateFormat("yyyy-mm-dd")).toBe(true);
    expect(isDateFormat("0.00%")).toBe(false);
    expect(isDateFormat('"Day" 0')).toBe(false);
    expect(isDateFormat("[h]:mm:ss")).toBe(true);
    expect(isDateFormat("General")).toBe(false);
  });
  test("int, float and empty columns", () => {
    const md = sheetToMarkdown([
      ["n", "f", "e", null],
      [1, 1.5, null, null],
      [2, 3, null, "x"],
    ]);
    expect(md).toBe("| n | f | e | Unnamed: 3 |\n| --- | --- | --- | --- |\n| 1 | 1.5 |  |  |\n| 2 | 3.0 |  | x |");
  });
  test("an empty sheet renders like markitdown", () => {
    expect(sheetToMarkdown([])).toBe("|\n|  |");
  });
  test("duplicate headers are de-duplicated like pandas", () => {
    expect(sheetToMarkdown([["a", "a", "a"], [1, 2, 3]]).split("\n")[0]).toBe("| a | a.1 | a.2 |");
  });
});

describe("pdf helpers (ports of markitdown)", () => {
  test("partial numbering lines are merged", () => {
    expect(mergePartialNumbering(".1\n\nThe intent\n.2\nNext")).toBe(".1 The intent\n.2 Next");
  });
  test("three aligned columns become a table", () => {
    const words = [];
    const rows = [["Item", "Qty", "Price"], ["Bolt", "4", "1.00"], ["Nut", "10", "0.20"]];
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < 3; c++) words.push({ text: rows[r]![c]!, x0: 72 + c * 150, x1: 100 + c * 150, top: 100 + r * 18 });
    }
    expect(formContent(words, 612)).toBe("| Item | Qty | Price |\n| ---- | --- | ----- |\n| Bolt | 4   | 1.00  |\n| Nut  | 10  | 0.20  |");
  });
  test("prose is not a form", () => {
    expect(formContent([{ text: "Just one line of text", x0: 72, x1: 300, top: 100 }], 612)).toBeNull();
  });
});

describe("text helpers", () => {
  test("Python float repr", () => {
    expect([120, 95.5, 0.1, 1e16, 1e-5, 0.0001, -2, 1234567890123456].map(pyFloatRepr)).toEqual([
      "120.0", "95.5", "0.1", "1e+16", "1e-05", "0.0001", "-2.0", "1234567890123456.0",
    ]);
  });
  test("markitdown output normalization", () => {
    expect(normalizeOutput("a  \nb\n\n\n\nc\t")).toBe("a\nb\n\nc");
  });
  test("charset detection: BOM, UTF-8, Windows-1251, Windows-1252", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])).text).toBe("A");
    expect(decodeText(enc("Zürich")).encoding).toBe("utf-8");
    const cp1251 = new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x2c, 0x20, 0xec, 0xe8, 0xf0, 0x21, 0x20, 0xc4, 0xee, 0xea, 0xf3, 0xec, 0xe5, 0xed, 0xf2]);
    expect(decodeText(cp1251).text).toBe("Привет, мир! Документ");
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xe9])).text).toBe("Café");
  });
});

describe("url helpers (Python urllib.parse)", () => {
  test("quote keeps / and unreserved characters", () => {
    expect(quote("/a b/(c)~d")).toBe("/a%20b/%28c%29~d");
    expect(quotePathPreservingPercent("/a%20b c")).toBe("/a%20b%20c");
  });
  test("urlparse/urlunparse round trip", () => {
    const u = urlparse("https://example.com/p;x?q=1#frag");
    expect(u).toEqual({ scheme: "https", netloc: "example.com", path: "/p", params: "x", query: "q=1", fragment: "frag" });
    expect(urlunparse(u)).toBe("https://example.com/p;x?q=1#frag");
    expect(urlunparse(urlparse("relative/page.html#s"))).toBe("relative/page.html#s");
  });
});

describe("detection", () => {
  const pdfBytes = enc("%PDF-1.4\n%fake\n");
  test("content signatures beat file extensions", () => {
    expect(detect({ bytes: pdfBytes, extension: ".docx" })).toBe("pdf");
  });
  test("explicit -x hint wins", () => {
    expect(detect({ bytes: enc("a,b\n1,2\n"), forcedExtension: "csv" })).toBe("csv");
  });
  test("notebooks, feeds and HTML are recognised by content", () => {
    expect(detect({ bytes: enc('{"cells": [], "nbformat": 4}') })).toBe("ipynb");
    expect(detect({ bytes: enc('<?xml version="1.0"?><rss version="2.0"><channel/></rss>') })).toBe("rss");
    expect(detect({ bytes: enc("<!doctype html><p>x</p>") })).toBe("html");
  });
  test("Office files inside a .zip name stay archives", () => {
    const docxLike = zipSync({ "word/document.xml": strToU8("<w:document/>") });
    expect(detect({ bytes: docxLike, extension: ".zip" })).toBe("zip");
    expect(detect({ bytes: docxLike })).toBe("docx");
  });
  test("unknown binary data is rejected", async () => {
    const bin = new Uint8Array(256).map((_, i) => i);
    expect(detect({ bytes: bin })).toBeNull();
    await expect(convertBytes(bin, { source: "blob.dat" })).rejects.toBeInstanceOf(UnsupportedFormatError);
  });
});

describe("zip safety", () => {
  test("a zip bomb stops at the size limit", () => {
    const bomb = zipSync({ "zeros.txt": new Uint8Array(4 * 1024 * 1024) }, { level: 9 });
    const zip = new ZipArchive(bomb, { maxTotalBytes: 1024 * 1024, maxEntries: 10 });
    expect(() => zip.read("zeros.txt")).toThrow(ZipError);
  });
  test("archives nested too deeply are refused", async () => {
    let z: Uint8Array = zipSync({ "a.txt": strToU8("hello") });
    for (let i = 0; i < 6; i++) z = zipSync({ [`level${i}.zip`]: z });
    const r = await convertBytes(z, { source: "deep.zip" });
    expect(r.markdown).not.toContain("hello");
    expect(r.warnings.join(" ")).toContain("nested deeper");
  });
});

describe("images", () => {
  test("PNG size and text chunks without exiftool", async () => {
    const r = await convertBytes(new Uint8Array(await Bun.file("corpus/files/image/chart.png").arrayBuffer()), { source: "chart.png" });
    expect(r.markdown).toContain("ImageSize: 300x160");
    expect(r.markdown).toContain("Title: Units by region");
  });
  test("JPEG EXIF including GPS", () => {
    const meta = imageMetadata(new Uint8Array(require("node:fs").readFileSync("corpus/files/image/photo.jpg")));
    expect(meta.get("GPSPosition")).toBe(`48 deg 51' 29.60" N, 2 deg 17' 40.20" E`);
    expect(meta.get("DateTimeOriginal")).toBe("2026:01:15 09:30:00");
  });
});

describe("review fixes", () => {
  test("nested archives share one inflate budget", async () => {
    const big = new Uint8Array(200 * 1024 * 1024);
    const inner = zipSync({ "zeros.txt": big }, { level: 9 });
    const outer = zipSync({ "a.zip": inner, "b.zip": inner }, { level: 0 });
    const r = await convertBytes(outer, { source: "outer.zip" });
    expect(r.warnings.join(" ")).toContain("size limit");
  }, 60_000);
  test("a DOCX that declares more than the limit is refused before mammoth", async () => {
    const docx = zipSync({ "word/document.xml": strToU8("<w:document/>"), "word/_rels/document.xml.rels": new Uint8Array(300 * 1024 * 1024) }, { level: 9 });
    await expect(convertBytes(docx, { source: "x.docx" })).rejects.toThrow(/size limit/);
  }, 60_000);
  test("an unknown charset falls back to detection", () => {
    expect(decodeText(enc("plain"), "windows-1250").text).toBe("plain");
  });
});
