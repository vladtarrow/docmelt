Content from the zip file `zip/bundle.zip`:

## File: readme.txt

This archive bundles a few corpus files.

## File: data/people.csv

| id | name | city | score | comment |
| --- | --- | --- | --- | --- |
| 1 | Ana Souza | São Paulo | 91.5 | likes "quoted" text |
| 2 | Björn Ek | Malmö | 78 | plain |
| 3 | Chen Wei | 上海 | 88 | comma, inside |
| 4 | Dana Levi | Haifa | 95 | pipe \| inside |
| 5 | Eve Smith | Leeds |  | two lines |

## File: docs/letter.docx

Dear reader,

This letter checks run formatting that converters often lose. The next words are formatted in different ways.

Struck: ~~old price~~, double struck: ~~older price~~, superscript: E = mc2, subscript: H2O.

Tab separated values stay on one line.

#### Two by two

|  |  |
| --- | --- |
| left top | right top |
| left bottom | right bottom |

Kind regards,

The corpus generator

## File: web/article.html

[Home](/) | [Guides](/guides/)

# Field Guide to Converting Documents

A short, **synthetic** article with *inline formatting*,
`inline_code()` and a [link with a title](https://example.com/docs/start?ref=guide#top "Start here").

## Why Markdown

Markdown keeps structure: headings, lists & tables survive, while layout noise does not.
Snake\_case\_words and 2 \* 3 = 6 need escaping.

* Plain text that models read well
* Diff-friendly
  + Line based
  + Small
* Portable

3. Third step first
4. Fourth step

### A table

| Format | Extension | Notes |
| --- | --- | --- |
| Word | .docx | headings, lists, tables |
| Excel | .xlsx | one table per sheet |
| PDF | .pdf | text layer only |

### Code

```
docmelt report.docx -o report.md
docmelt ./inbox -o ./converted
```

> Convert once, read many times.

Line one
Line two after a break.

![Pipeline diagram](/img/diagram.png) An inline image above.

![tiny](data:image/png;base64...) Data URI image.

Links: mail us, script link,
[relative page](relative/page.html), [spaces and parens](https://example.com/a%20b/%28c%29),
and <https://example.com/auto>.

[x]  Done item [ ]  Open item

Term
:   Definition of the term.

Entities: <tag> © 2026 — café.

---

~~Deleted~~, ~~struck~~, <u>underlined</u>, **bold** and *italic*.

Footer text · synthetic

## File: archive/nested.zip

Content from the zip file `nested.zip`:

## File: hello.txt

Hello from a nested archive.