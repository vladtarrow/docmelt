// Expected strings below were produced by markitdown 0.1.9 (markdownify 1.2.4)
// on the same input, except where a test says docmelt deliberately differs.

import { describe, expect, test } from "bun:test";
import { htmlToMarkdown } from "../src/html2md";
import { normalizeOutput } from "../src/util/text";

const md = (html: string) => normalizeOutput(htmlToMarkdown(html).markdown);

describe("html2md matches markitdown", () => {
  const cases: [string, string][] = [
    ["<p>Hello <b> bold </b>world</p>", "Hello  **bold** world"],
    ["<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li></ul><p>after</p>", "* a\n  + b\n    - c\n\nafter"],
    ["<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>", "|  |  |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |"],
    ["<h2>Head <img src=x.png alt=pic></h2>", "## Head ![pic](x.png)"],
    ["<p>a<br>b</p>", "a\nb"],
    ["<pre>  code\n   indented\n</pre>", "```\n  code\n   indented\n```"],
    ["<p>x &nbsp; y</p>", "x   y"],
    ["<div>a</div>text<div>b</div>", "a\n\ntext\n\nb"],
    ['<a href="https://x.com/a_b">https://x.com/a_b</a>', "<https://x.com/a_b>"],
    ['<ol start="0"><li>z</li><li>o</li></ol>', "0. z\n1. o"],
    ["<blockquote><p>a</p><p>b</p></blockquote>", "> a\n>\n> b"],
    ["<p>one\n two\n\n three</p>", "one\ntwo\nthree"],
  ];
  for (const [html, expected] of cases) {
    test(html, () => expect(md(html)).toBe(expected));
  }

  test("drops script and style, keeps body only", () => {
    expect(md("<html><head><title>T</title><style>p{}</style></head><body><script>x()</script><p>Hi</p></body></html>")).toBe("Hi");
    expect(htmlToMarkdown("<title>T</title><p>x</p>").title).toBe("T");
  });

  test("escapes emphasis characters in text but not in code", () => {
    expect(md("<p>snake_case * star <code>a_b*c</code></p>")).toBe("snake\\_case \\* star `a_b*c`");
  });

  test("drops non-web link schemes and quotes paths", () => {
    expect(md('<p><a href="mailto:x@example.com">mail</a> <a href="javascript:void(0)">js</a></p>')).toBe("mail js");
    expect(md('<a href="https://example.com/a b/(c)">x</a>')).toBe("[x](https://example.com/a%20b/%28c%29)");
    expect(md('<a href="https://example.com/%7Euser">x</a>')).toBe("[x](https://example.com/%7Euser)");
  });

  test("truncates data URIs unless asked to keep them", () => {
    const html = '<img src="data:image/png;base64,AAAA" alt="a">';
    expect(md(html)).toBe("![a](data:image/png;base64...)");
    expect(normalizeOutput(htmlToMarkdown(html, { keepDataUris: true }).markdown)).toBe("![a](data:image/png;base64,AAAA)");
  });

  test("checkboxes and definition lists", () => {
    expect(md('<p><input type="checkbox" checked> done</p>')).toBe("[x]  done");
    expect(md("<dl><dt>Term</dt><dd>Meaning</dd></dl>")).toBe("Term\n:   Meaning");
  });

  test("code spans pick a delimiter longer than inner backticks", () => {
    expect(md("<p><code>a`b</code></p>")).toBe("`` a`b ``");
  });

  test("deeply nested markup falls back to plain text instead of crashing", () => {
    const deep = "<div>".repeat(20000) + "deep text" + "</div>".repeat(20000);
    expect(md(deep)).toContain("deep text");
  });
});

describe("html2md deliberate differences", () => {
  test("pipes inside table cells are escaped", () => {
    expect(md("<table><tr><th>a</th></tr><tr><td>b|c</td></tr></table>")).toBe("| a |\n| --- |\n| b\\|c |");
  });
  test("a caption does not drop the header separator", () => {
    expect(md("<table><caption>Cap</caption><tr><th>h</th></tr><tr><td>v</td></tr></table>")).toBe("Cap\n\n| h |\n| --- |\n| v |");
  });
  test("a nested table is flattened into its cell", () => {
    const html = "<table><tr><td>outer</td><td><table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table></td></tr></table>";
    expect(md(html)).toBe("|  |  |\n| --- | --- |\n| outer | a / b; c / d |");
  });
});
