**English** | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# docmelt

**Turn Word, PowerPoint, Excel, PDF, HTML, EPUB, notebook and ZIP files into markitdown-style Markdown with one executable: no Python, no install, with an MCP server and an agent skill built in.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml)

![docmelt converting a PDF invoice and a PowerPoint deck to Markdown](docs/demo.svg)

*The image above is the real output of `scripts/render-demo.ts`, which runs docmelt on files from the test corpus.*

On a public test corpus, docmelt's output is byte-for-byte identical to [markitdown](https://github.com/microsoft/markitdown)'s for 13 of 25 files, and the words match 99.0% overall (details in [Parity with markitdown](#parity-with-markitdown)).

## Quick start

Windows (PowerShell):

```powershell
Invoke-WebRequest https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-windows-x64.exe -OutFile docmelt.exe
.\docmelt.exe report.docx -o report.md
```

Linux (on macOS with Apple silicon use `docmelt-darwin-arm64`):

```sh
curl -fL -o docmelt https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-linux-x64 && chmod +x docmelt
./docmelt report.pdf -o report.md
```

With Node.js 20 or newer, nothing to download:

```sh
npx -y github:vladtarrow/docmelt report.pptx
```

## Features

- **One file, three platforms:** Windows x64, Linux x64 and macOS arm64 executables. No Python, no runtime, works offline.
- **Inputs:** DOCX, PPTX, XLSX, PDF (text layer), HTML and URLs, CSV/TSV, JSON/JSON Lines, XML with RSS and Atom feeds, EPUB, Jupyter notebooks, ZIP (every supported file inside, recursively), and image metadata (PNG, JPEG, GIF, WebP, BMP, TIFF) without exiftool.
- **markitdown-compatible output:** same headings, tables, slide markers, sheet headings and ZIP headers, checked by a parity suite in CI.
- **Command-line flags like markitdown's:** `-o`, `-x/--extension`, `-m/--mime-type`, `-c/--charset`, `--keep-data-uris`, and stdin input.
- **Folders:** `docmelt ./inbox -o ./inbox-md` converts every supported file and mirrors the folder tree.
- **Word equations become LaTeX** (`$$x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}$$`).
- **`--json`** prints `{source, format, title, markdown, warnings}` for scripts.
- **MCP server:** `docmelt mcp` exposes one tool, `convert_to_markdown(path_or_url)`, with optional `--root` sandboxing and `--no-fetch`.
- **Agent skill** in [`skills/docmelt/`](skills/docmelt/SKILL.md) tells coding agents to convert binary documents instead of reading raw bytes.

### Use it from coding agents

Claude Code plugin (skill and MCP server; the MCP server needs Node.js 20+):

```
/plugin marketplace add vladtarrow/docmelt
/plugin install docmelt@docmelt
```

The skill alone, for Claude Code, Codex, Cursor, OpenCode and other agents (installer needs Node.js 22.20+):

```sh
npx skills add vladtarrow/docmelt
```

MCP server only, with the executable on your PATH:

```sh
claude mcp add --transport stdio docmelt -- docmelt mcp
codex mcp add docmelt -- docmelt mcp
gemini mcp add -s user docmelt docmelt mcp
opencode mcp add docmelt -- docmelt mcp
```

<details>
<summary>Config files for Cursor, VS Code, Claude Desktop, Codex, Gemini CLI and OpenCode</summary>

Cursor (`~/.cursor/mcp.json` or `.cursor/mcp.json`), Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json` on Windows, `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS), Gemini CLI (`~/.gemini/settings.json`) and Claude Code projects (`.mcp.json`):

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"] } } }
```

VS Code / GitHub Copilot (`.mcp.json` at the workspace root or `~/.copilot/mcp-config.json`):

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"], "tools": ["*"] } } }
```

Codex CLI (`~/.codex/config.toml`):

```toml
[mcp_servers.docmelt]
command = "docmelt"
args = ["mcp"]
```

OpenCode (`opencode.json`):

```json
{ "mcp": { "servers": { "docmelt": { "type": "local", "command": ["docmelt", "mcp"] } } } }
```

Without the executable, use `"command": "node"` with `"args": ["/absolute/path/to/docmelt/bin/docmelt.mjs", "mcp"]`. Claude Desktop needs absolute paths.

</details>

### Use it in GitHub Actions

Convert documents to Markdown in a workflow, for example before indexing them for RAG. The action downloads the release binary for the runner (Linux x64, Windows x64, macOS arm64), checks its SHA-256 sum and writes `<output>/<path>.md` for every match. Outputs: `output`, `count`, `docmelt` (path to the executable).

```yaml
- uses: actions/checkout@v4
- uses: vladtarrow/docmelt@v0.1.2
  with:
    files: |
      docs/**/*.docx
      reports/*.pdf
    output: markdown
- run: ls -R markdown
```

## How it works

docmelt is written in TypeScript and compiled with `bun build --compile` into a single executable, which embeds the Bun runtime. Each format has its own converter:

| Format | How |
| --- | --- |
| DOCX | [mammoth.js](https://github.com/mwilliamson/mammoth.js) to HTML (markitdown uses python-mammoth, from the same author), then HTML to Markdown; equations go through a port of markitdown's OMML-to-LaTeX module |
| HTML, EPUB, feeds | A TypeScript port of [markdownify](https://github.com/matthewwithanm/python-markdownify) 1.2.4 with markitdown's custom rules, on [htmlparser2](https://github.com/fb55/htmlparser2) |
| PPTX, XLSX | OOXML read directly. Shapes follow python-pptx's ordering and placeholder rules, and cells use pandas' number formatting |
| PDF | [pdf.js](https://github.com/mozilla/pdf.js) (through [unpdf](https://github.com/unjs/unpdf)) for the text layer. Lines and paragraphs are grouped with pdfminer's margins, and markitdown's form/table detector is ported |
| CSV/TSV | A transcription of CPython's `csv` reader |
| ZIP, images | Own ZIP reader with zip-bomb limits; EXIF, XMP, PNG text chunks and GPS parsed natively |

The same code also ships as a 3 MB Node.js bundle (`bin/docmelt.mjs`), which is what `npx` and the Claude Code plugin run.

### Parity with markitdown

[`corpus/files/`](corpus/) holds 27 test documents, all generated by [`bench/make_corpus.py`](bench/make_corpus.py). [`bench/run_markitdown.py`](bench/run_markitdown.py) recorded markitdown 0.1.9's output for each, and `bun run parity` (also in CI) compares docmelt against those references. *Similarity* is 2·LCS / (|a|+|b|) over the words of both outputs, after Unicode normalization and lower-casing, with punctuation and Markdown syntax dropped. *Identical* means byte-for-byte equal.

| Format | Files | Identical | Mean similarity | Lowest |
| --- | --- | --- | --- | --- |
| DOCX | 4 | 3/4 | 100.0% | 100.0% |
| PPTX | 2 | 0/2 | 100.0% | 100.0% |
| XLSX | 2 | 0/2 | 98.0% | 96.6% |
| PDF | 3 | 1/3 | 94.9% | 87.0% |
| HTML | 2 | 1/2 | 100.0% | 100.0% |
| CSV, TSV | 2 | 1/2 | 100.0% | 100.0% |
| EPUB | 1 | 1/1 | 100.0% | 100.0% |
| Notebook | 1 | 1/1 | 100.0% | 100.0% |
| JSON, JSON Lines | 2 | 0/2 | 97.6% | 97.6% |
| XML, RSS, Atom | 3 | 2/3 | 99.6% | 98.7% |
| ZIP | 1 | 1/1 | 100.0% | 100.0% |
| Text, Markdown | 2 | 2/2 | 100.0% | 100.0% |
| **All** | **25** | **13/25** | **99.0%** | **87.0%** |

The two images are not compared, because markitdown prints nothing for images unless exiftool is installed. Per-file results are in [`bench/results/parity.md`](bench/results/parity.md). The corpus is synthetic and small; real documents are messier, so treat these figures as a regression test, not a guarantee.

### Where docmelt differs

Each of these differences is deliberate:

- **PDF:** on the two-column file, both tools output the same 1,100 words, but pdfminer moves a paragraph from the top of the right column up under the title, while docmelt keeps the drawing order (87.0% similarity). docmelt also never prints `(cid:127)` placeholders for unmapped glyphs, keeps list bullets in place, and separates pages with a blank line instead of a form feed.
- **Tables:** a `|` inside a cell is escaped, so it can't split the cell. A `<caption>` no longer suppresses the header separator, and a table nested in a cell is flattened to `a / b; c / d` instead of being spread over extra columns.
- **XLSX:** empty cells are empty instead of `NaN`, error cells show their code (`#DIV/0!`), and line breaks inside a cell become spaces instead of a literal `\n`.
- **PPTX:** a line break inside a paragraph is a newline instead of a vertical-tab character.
- **JSON, JSON Lines, generic XML** are wrapped in a fenced code block. TSV becomes a table.
- **Notebooks:** the code-fence language comes from the notebook metadata instead of always being `python`.
- **Images:** size, EXIF, GPS and PNG text fields are read without exiftool.

## Comparison with alternatives

### Speed and memory vs markitdown

Machine: Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz, 32 GB RAM, Windows 10 (10.0.19045). markitdown 0.1.9 on Python 3.12.10; docmelt executable built with Bun 1.3.14 (96.2 MB). Measured 2026-11-30.

| File | Size | CLI: docmelt | CLI: markitdown | Speed-up | Peak memory: docmelt | Peak memory: markitdown | In-process: docmelt | In-process: markitdown | Speed-up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| docx | 37 KB | 1.00 s | 13.72 s | 13.8x | 119 MB | 161 MB | 122 ms | 867 ms | 7.1x |
| pptx | 44 KB | 0.75 s | 13.26 s | 17.8x | 81 MB | 149 MB | 15 ms | 93 ms | 6.2x |
| xlsx | 6 KB | 0.55 s | 14.03 s | 25.7x | 76 MB | 148 MB | 7 ms | 97 ms | 13.6x |
| pdf | 3 KB | 1.06 s | 14.68 s | 13.9x | 96 MB | 149 MB | 19 ms | 216 ms | 11.4x |
| html | 3 KB | 0.51 s | 16.29 s | 31.7x | 74 MB | 149 MB | 4 ms | 39 ms | 9.3x |
| docx (large) | 82 KB | 1.85 s | 18.74 s | 10.1x | 161 MB | 164 MB | 659 ms | 4325 ms | 6.6x |
| pptx (large) | 164 KB | 0.75 s | 16.21 s | 21.6x | 111 MB | 154 MB | 109 ms | 2096 ms | 19.3x |
| xlsx (large) | 1,044 KB | 1.92 s | 54.22 s | 28.2x | 190 MB | 424 MB | 941 ms | 32458 ms | 34.5x |
| pdf (large) | 126 KB | 1.17 s | 41.10 s | 35.2x | 150 MB | 152 MB | 527 ms | 33004 ms | 62.6x |
| html (large) | 316 KB | 0.76 s | 17.48 s | 23.0x | 107 MB | 150 MB | 142 ms | 1838 ms | 13.0x |
| csv (large) | 3,736 KB | 1.24 s | 14.81 s | 12.0x | 215 MB | 215 MB | 548 ms | 2727 ms | 5.0x |
| epub (large) | 99 KB | 0.64 s | 13.66 s | 21.2x | 87 MB | 149 MB | 161 ms | 333 ms | 2.1x |

*CLI* is one process per file, start-up and imports included (markitdown's Python imports take most of its ~13 s here). *In-process* is one conversion with the tool already loaded. Peak memory is the peak working set of the process. Medians of 2–5 runs on one laptop while other programs were running, so treat the ratios as rough. Reproduce with [`bench/bench.py`](bench/bench.py); raw numbers in [`bench/results/bench.json`](bench/results/bench.json).

### Other tools

| Project | What it is | Where it is better than docmelt |
| --- | --- | --- |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | The Python original (MIT) that docmelt follows | Many more inputs (Outlook `.msg`, old `.xls`, audio transcription, YouTube, Azure Document Intelligence for OCR), LLM image captions, a plugin system, a Python API, and a large community |
| [SylphxAI/anymd](https://github.com/SylphxAI/anymd) | A Rust CLI and MCP server | OCR, audio and video, outline/search MCP tools, packages for npm, PyPI, Homebrew and Docker. It aims to beat markitdown's output, not match it |
| [muthuishere/anymd](https://github.com/muthuishere/anymd) | A pure Go library and binary | A Go library API and a 15 MB static binary |
| [docling](https://github.com/docling-project/docling), [MinerU](https://github.com/opendatalab/MinerU) | Python document AI | Layout models and OCR for scans, complex PDFs and tables; much heavier |
| [pandoc](https://pandoc.org/) | Universal document converter | Writes as well as reads, with dozens of formats and a mature DOCX reader; no PDF input |

Choose docmelt when you want markitdown's output in pipelines or agents without a Python environment.

## FAQ

**Does it send my documents anywhere?** No. Conversion runs locally. The only network access is fetching a URL you pass, or one an MCP client asks for. There is no telemetry. See [SECURITY.md](SECURITY.md).

**Is the MCP server safe to give an agent?** It can read any file the process can read and fetch any URL. Use `docmelt mcp --root <project folder> --no-fetch` to restrict it. Converted text can contain prompt injections; docmelt doesn't filter them.

**Scanned PDFs?** docmelt reads only the text layer. Scanned pages produce no text and a warning, because there is no OCR in v0.1.

**Why is the executable so big?** It contains the Bun JavaScript runtime: about 96 MB on Windows, 92 MB on Linux and 64 MB on macOS, or 24–38 MB zipped. For comparison, a Python venv with `markitdown[all]` was 281 MB on the benchmark machine. The Node.js bundle is 3 MB.

**What is not supported?** Old binary Office files (`.doc`, `.xls`, `.ppt`), Outlook `.msg`, audio, video, OCR and password-protected PDFs.

**PowerShell redirection garbles the text.** Windows PowerShell 5.1 re-encodes output redirected with `>`. Use `-o file.md` instead.

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains the corpus, the parity references and the tests (`bun test`, `bun run parity`).

## License

MIT, see [LICENSE](LICENSE). Bundled third-party code and ported code keep their licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Credits

Inspired by [microsoft/markitdown](https://github.com/microsoft/markitdown) (MIT), whose converters docmelt ports. The HTML converter is a port of [python-markdownify](https://github.com/matthewwithanm/python-markdownify) (MIT), and the Word equation converter comes from [dwml](https://github.com/xiilei/dwml) (Apache-2.0) via markitdown. Parsing is done by [mammoth.js](https://github.com/mwilliamson/mammoth.js), [pdf.js](https://github.com/mozilla/pdf.js), [unpdf](https://github.com/unjs/unpdf), [htmlparser2](https://github.com/fb55/htmlparser2) and [fflate](https://github.com/101arrowz/fflate). Executables are built with [Bun](https://bun.sh).
