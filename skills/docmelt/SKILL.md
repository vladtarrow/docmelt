---
name: docmelt
description: Convert binary documents to Markdown with the docmelt executable before reading them. Use whenever you need the contents of a .docx, .pptx, .xlsx, .pdf, .epub, .ipynb or .zip file (or a web page, .csv, .tsv, RSS/Atom feed), instead of opening the raw bytes, guessing from the file name, or writing a throwaway parser. Also use it to turn a whole folder of office files into Markdown.
---

# docmelt: read documents as Markdown

Office files, PDFs and e-books are zip archives or binary streams. Reading
their bytes wastes context and returns nothing useful. Convert them first and
read the Markdown.

## 1. Find the converter

Use the first one that works:

1. The `convert_to_markdown` MCP tool, if it is listed in your tools
   (argument: `path_or_url`).
2. `docmelt --version` on the PATH.
3. `npx -y github:vladtarrow/docmelt --version` (needs Node.js 20+).

If none works, tell the user how to install it (see [install.md](install.md))
and stop; do not try to parse the format yourself.

## 2. Convert

```
docmelt report.docx                  # Markdown on stdout
docmelt deck.pptx -o deck.md         # write a file
docmelt https://example.com/page     # a web page or a remote file
docmelt ./inbox -o ./inbox-md        # every supported file in a folder
```

- Prefer `-o file.md` over shell redirection (`>`): Windows PowerShell 5.1
  re-encodes redirected output.
- For data from stdin, give the format: `cat x.bin | docmelt -x pdf`.
- Exit code 0 means success; 1 means a file could not be converted (the reason
  is on stderr); 2 means a usage error.

## 3. Read large results in parts

A long PDF or spreadsheet can produce more Markdown than you should load at
once. Write it to a file, then look at the structure before reading:

```
docmelt big.pdf -o big.md
grep -n "^#" big.md | head -50          # headings and slide markers
grep -n "keyword" big.md                # find the part you need
```

Then read only the line ranges you need. Slides appear as
`<!-- Slide number: N -->`, sheets as `## SheetName`, files inside a ZIP as
`## File: path`.

## 4. Know the limits

- PDF: only the text layer. A scanned PDF gives little or no text (docmelt
  prints a warning); say so instead of guessing what the pages contain.
- Images: metadata only (size, EXIF, GPS). No OCR or captions.
- Old binary formats (.doc, .xls, .ppt) and Outlook .msg are not supported.
- Equations in Word files become LaTeX (`$...$`).

See [formats.md](formats.md) for what each format turns into.
