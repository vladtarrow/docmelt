# What each format becomes

| Input | Markdown output |
| --- | --- |
| Word `.docx` | Headings, paragraphs, bold/italic/underline, lists, tables, links; images as `![alt](data:...)` placeholders; equations as LaTeX |
| PowerPoint `.pptx` | `<!-- Slide number: N -->`, the title as `# Title`, text in reading order, tables, charts as data tables, image alt text, `### Notes:` |
| Excel `.xlsx` | One `## SheetName` and one table per sheet, hidden sheets included |
| PDF | Text layer as paragraphs; pages with aligned columns (invoices, forms) as tables |
| HTML, URLs | The page body; scripts and styles dropped; Wikipedia pages trimmed to the article |
| CSV, TSV | One table |
| JSON, JSON Lines, XML | A fenced code block; RSS and Atom feeds become a list of items |
| EPUB | Title, authors and other metadata, then every chapter |
| Jupyter `.ipynb` | Markdown cells, code cells in fences (outputs are left out) |
| ZIP | `## File: path` for every supported file inside, recursively |
| Images | `ImageSize`, `Title`, `Description`, `DateTimeOriginal`, `GPSPosition` and similar fields |
| `.txt`, `.md` | Passed through |
