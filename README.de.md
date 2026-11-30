[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | **Deutsch** | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# docmelt

**Wandelt Word-, PowerPoint-, Excel-, PDF-, HTML-, EPUB-, Notebook- und ZIP-Dateien mit einer einzigen ausführbaren Datei in Markdown im Stil von markitdown um: kein Python, keine Installation, mit eingebautem MCP-Server und Agent-Skill.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml)

![docmelt wandelt eine PDF-Rechnung und eine PowerPoint-Präsentation in Markdown um](docs/demo.svg)

*Das Bild oben ist die echte Ausgabe von `scripts/render-demo.ts`, das docmelt auf Dateien aus dem Testkorpus ausführt.*

Auf einem öffentlichen Testkorpus ist die Ausgabe von docmelt bei 13 von 25 Dateien Byte für Byte identisch mit der von [markitdown](https://github.com/microsoft/markitdown), und insgesamt stimmen die Wörter zu 99.0% überein (Details unter [Parität mit markitdown](#parität-mit-markitdown)).

## Schnellstart

Windows (PowerShell):

```powershell
Invoke-WebRequest https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-windows-x64.exe -OutFile docmelt.exe
.\docmelt.exe report.docx -o report.md
```

Linux (unter macOS mit Apple Silicon `docmelt-darwin-arm64` verwenden):

```sh
curl -fL -o docmelt https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-linux-x64 && chmod +x docmelt
./docmelt report.pdf -o report.md
```

Mit Node.js 20 oder neuer, ohne Download:

```sh
npx -y github:vladtarrow/docmelt report.pptx
```

## Funktionen

- **Eine Datei, drei Plattformen:** ausführbare Dateien für Windows x64, Linux x64 und macOS arm64. Kein Python, keine Laufzeitumgebung, funktioniert offline.
- **Eingaben:** DOCX, PPTX, XLSX, PDF (Textebene), HTML und URLs, CSV/TSV, JSON/JSON Lines, XML mit RSS- und Atom-Feeds, EPUB, Jupyter-Notebooks, ZIP (jede unterstützte Datei darin, rekursiv) und Bildmetadaten (PNG, JPEG, GIF, WebP, BMP, TIFF) ohne exiftool.
- **markitdown-kompatible Ausgabe:** gleiche Überschriften, Tabellen, Folienmarkierungen, Tabellenblatt-Überschriften und ZIP-Header, geprüft durch eine Paritäts-Testsuite in der CI.
- **Kommandozeilenoptionen wie bei markitdown:** `-o`, `-x/--extension`, `-m/--mime-type`, `-c/--charset`, `--keep-data-uris` und Eingabe über stdin.
- **Ordner:** `docmelt ./inbox -o ./inbox-md` konvertiert jede unterstützte Datei und bildet die Ordnerstruktur nach.
- **Word-Formeln werden zu LaTeX** (`$$x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}$$`).
- **`--json`** gibt `{source, format, title, markdown, warnings}` für Skripte aus.
- **MCP-Server:** `docmelt mcp` stellt ein Tool bereit, `convert_to_markdown(path_or_url)`, optional mit `--root`-Sandboxing und `--no-fetch`.
- **Agent-Skill** in [`skills/docmelt/`](skills/docmelt/SKILL.md) weist Coding-Agents an, Binärdokumente zu konvertieren, statt rohe Bytes zu lesen.

### Verwendung mit Coding-Agents

Claude-Code-Plugin (Skill und MCP-Server; der MCP-Server benötigt Node.js 20+):

```
/plugin marketplace add vladtarrow/docmelt
/plugin install docmelt@docmelt
```

Nur der Skill, für Claude Code, Codex, Cursor, OpenCode und andere Agents (der Installer benötigt Node.js 22.20+):

```sh
npx skills add vladtarrow/docmelt
```

Nur der MCP-Server, mit der ausführbaren Datei im PATH:

```sh
claude mcp add --transport stdio docmelt -- docmelt mcp
codex mcp add docmelt -- docmelt mcp
gemini mcp add -s user docmelt docmelt mcp
opencode mcp add docmelt -- docmelt mcp
```

<details>
<summary>Konfigurationsdateien für Cursor, VS Code, Claude Desktop, Codex, Gemini CLI und OpenCode</summary>

Cursor (`~/.cursor/mcp.json` oder `.cursor/mcp.json`), Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json` unter Windows, `~/Library/Application Support/Claude/claude_desktop_config.json` unter macOS), Gemini CLI (`~/.gemini/settings.json`) und Claude-Code-Projekte (`.mcp.json`):

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"] } } }
```

VS Code / GitHub Copilot (`.mcp.json` im Stammverzeichnis des Workspace oder `~/.copilot/mcp-config.json`):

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

Ohne die ausführbare Datei `"command": "node"` mit `"args": ["/absolute/path/to/docmelt/bin/docmelt.mjs", "mcp"]` verwenden. Claude Desktop benötigt absolute Pfade.

</details>

### In GitHub Actions verwenden

Konvertiert Dokumente in einem Workflow nach Markdown, etwa bevor sie für RAG indexiert werden. Die Action lädt das Release-Binary für den Runner (Linux x64, Windows x64, macOS arm64), prüft die SHA-256-Summe und schreibt für jeden Treffer `<output>/<path>.md`. Ausgaben: `output`, `count`, `docmelt` (Pfad zur ausführbaren Datei).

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

## Funktionsweise

docmelt ist in TypeScript geschrieben und wird mit `bun build --compile` zu einer einzigen ausführbaren Datei kompiliert, die die Bun-Laufzeitumgebung enthält. Jedes Format hat einen eigenen Konverter:

| Format | Wie |
| --- | --- |
| DOCX | [mammoth.js](https://github.com/mwilliamson/mammoth.js) nach HTML (markitdown verwendet python-mammoth vom selben Autor), dann HTML nach Markdown; Formeln laufen über eine Portierung des OMML-zu-LaTeX-Moduls von markitdown |
| HTML, EPUB, Feeds | Eine TypeScript-Portierung von [markdownify](https://github.com/matthewwithanm/python-markdownify) 1.2.4 mit den eigenen Regeln von markitdown, auf Basis von [htmlparser2](https://github.com/fb55/htmlparser2) |
| PPTX, XLSX | OOXML wird direkt gelesen. Formen folgen der Reihenfolge und den Platzhalterregeln von python-pptx, Zellen verwenden die Zahlenformatierung von pandas |
| PDF | [pdf.js](https://github.com/mozilla/pdf.js) (über [unpdf](https://github.com/unjs/unpdf)) für die Textebene. Zeilen und Absätze werden mit den Abständen von pdfminer gruppiert, und die Formular-/Tabellenerkennung von markitdown ist portiert |
| CSV/TSV | Eine Übertragung des `csv`-Readers von CPython |
| ZIP, Bilder | Eigener ZIP-Reader mit Zip-Bomb-Grenzen; EXIF, XMP, PNG-Text-Chunks und GPS werden nativ ausgewertet |

Derselbe Code wird auch als 3 MB großes Node.js-Bundle (`bin/docmelt.mjs`) ausgeliefert; dieses führen `npx` und das Claude-Code-Plugin aus.

### Parität mit markitdown

[`corpus/files/`](corpus/) enthält 27 Testdokumente, die alle von [`bench/make_corpus.py`](bench/make_corpus.py) erzeugt werden. [`bench/run_markitdown.py`](bench/run_markitdown.py) hat für jedes die Ausgabe von markitdown 0.1.9 aufgezeichnet, und `bun run parity` (auch in der CI) vergleicht docmelt mit diesen Referenzen. *Ähnlichkeit* ist 2·LCS / (|a|+|b|) über die Wörter beider Ausgaben, nach Unicode-Normalisierung und Kleinschreibung, ohne Satzzeichen und Markdown-Syntax. *Identisch* bedeutet Byte für Byte gleich.

| Format | Dateien | Identisch | Mittlere Ähnlichkeit | Niedrigste |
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
| **Gesamt** | **25** | **13/25** | **99.0%** | **87.0%** |

Die beiden Bilder werden nicht verglichen, weil markitdown für Bilder nichts ausgibt, solange exiftool nicht installiert ist. Ergebnisse pro Datei stehen in [`bench/results/parity.md`](bench/results/parity.md). Der Korpus ist synthetisch und klein; echte Dokumente sind unordentlicher, daher sind diese Zahlen als Regressionstest zu verstehen, nicht als Garantie.

### Wo docmelt abweicht

Jede dieser Abweichungen ist beabsichtigt:

- **PDF:** Bei der zweispaltigen Datei geben beide Tools dieselben 1,100 Wörter aus, aber pdfminer verschiebt einen Absatz vom Anfang der rechten Spalte nach oben unter den Titel, während docmelt die Zeichenreihenfolge beibehält (87.0% Ähnlichkeit). docmelt gibt außerdem nie `(cid:127)`-Platzhalter für nicht zugeordnete Glyphen aus, lässt Aufzählungszeichen an ihrer Stelle und trennt Seiten mit einer Leerzeile statt mit einem Seitenvorschub.
- **Tabellen:** Ein `|` in einer Zelle wird maskiert, damit es die Zelle nicht teilen kann. Eine `<caption>` unterdrückt nicht mehr die Trennzeile unter dem Tabellenkopf, und eine in einer Zelle verschachtelte Tabelle wird zu `a / b; c / d` abgeflacht, statt auf zusätzliche Spalten verteilt zu werden.
- **XLSX:** Leere Zellen sind leer statt `NaN`, Fehlerzellen zeigen ihren Code (`#DIV/0!`), und Zeilenumbrüche in einer Zelle werden zu Leerzeichen statt zu einem wörtlichen `\n`.
- **PPTX:** Ein Zeilenumbruch innerhalb eines Absatzes ist ein Zeilenvorschub statt eines vertikalen Tabulatorzeichens.
- **JSON, JSON Lines, generisches XML** werden in einen eingezäunten Codeblock gesetzt. TSV wird zu einer Tabelle.
- **Notebooks:** Die Sprache des Codeblocks stammt aus den Notebook-Metadaten, statt immer `python` zu sein.
- **Bilder:** Größe, EXIF-, GPS- und PNG-Textfelder werden ohne exiftool gelesen.

## Vergleich mit Alternativen

### Geschwindigkeit und Speicher im Vergleich zu markitdown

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

*CLI* heißt ein Prozess pro Datei, einschließlich Start und Importen (die Python-Importe machen hier den Großteil von markitdowns ~13 s aus). *Im Prozess* ist eine Konvertierung bei bereits geladenem Werkzeug. Der Spitzenspeicher ist das maximale Working Set des Prozesses. Mediane aus 2–5 Läufen auf einem Laptop, auf dem andere Programme liefen; die Faktoren sind daher grob. [`bench/bench.py`](bench/bench.py), [`bench/results/bench.json`](bench/results/bench.json)

### Andere Tools

| Projekt | Was es ist | Wo es besser ist als docmelt |
| --- | --- | --- |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | Das Python-Original (MIT), dem docmelt folgt | Viel mehr Eingaben (Outlook `.msg`, altes `.xls`, Audiotranskription, YouTube, Azure Document Intelligence für OCR), LLM-Bildbeschreibungen, ein Plugin-System, eine Python-API und eine große Community |
| [SylphxAI/anymd](https://github.com/SylphxAI/anymd) | Ein CLI und MCP-Server in Rust | OCR, Audio und Video, MCP-Tools für Gliederung und Suche, Pakete für npm, PyPI, Homebrew und Docker. Es will die Ausgabe von markitdown übertreffen, nicht nachbilden |
| [muthuishere/anymd](https://github.com/muthuishere/anymd) | Eine reine Go-Bibliothek und Binärdatei | Eine Go-Bibliotheks-API und eine 15 MB große statische Binärdatei |
| [docling](https://github.com/docling-project/docling), [MinerU](https://github.com/opendatalab/MinerU) | Dokument-KI in Python | Layoutmodelle und OCR für Scans, komplexe PDFs und Tabellen; deutlich schwergewichtiger |
| [pandoc](https://pandoc.org/) | Universeller Dokumentkonverter | Schreibt und liest, mit Dutzenden Formaten und einem ausgereiften DOCX-Reader; keine PDF-Eingabe |

docmelt ist die richtige Wahl, wenn die Ausgabe von markitdown in Pipelines oder Agents ohne Python-Umgebung gebraucht wird.

## FAQ

**Sendet es meine Dokumente irgendwohin?** Nein. Die Konvertierung läuft lokal. Der einzige Netzwerkzugriff ist das Abrufen einer übergebenen URL oder einer, die ein MCP-Client anfordert. Es gibt keine Telemetrie. Siehe [SECURITY.md](SECURITY.md).

**Kann man den MCP-Server gefahrlos einem Agent geben?** Er kann jede Datei lesen, die der Prozess lesen kann, und jede URL abrufen. Mit `docmelt mcp --root <project folder> --no-fetch` lässt er sich einschränken. Konvertierter Text kann Prompt-Injections enthalten; docmelt filtert sie nicht.

**Gescannte PDFs?** docmelt liest nur die Textebene. Gescannte Seiten liefern keinen Text und eine Warnung, weil es in v0.1 keine OCR gibt.

**Warum ist die ausführbare Datei so groß?** Sie enthält die JavaScript-Laufzeitumgebung Bun: etwa 96 MB unter Windows, 92 MB unter Linux und 64 MB unter macOS, gezippt 24–38 MB. Zum Vergleich: Ein Python-venv mit `markitdown[all]` war auf dem Benchmark-Rechner 281 MB groß. Das Node.js-Bundle hat 3 MB.

**Was wird nicht unterstützt?** Alte binäre Office-Dateien (`.doc`, `.xls`, `.ppt`), Outlook `.msg`, Audio, Video, OCR und passwortgeschützte PDFs.

**PowerShell-Umleitung verstümmelt den Text.** Windows PowerShell 5.1 kodiert Ausgaben, die mit `>` umgeleitet werden, neu. Stattdessen `-o file.md` verwenden.

## Mitwirken

Issues und Pull Requests sind willkommen. [CONTRIBUTING.md](CONTRIBUTING.md) erklärt den Korpus, die Paritätsreferenzen und die Tests (`bun test`, `bun run parity`).

## Lizenz

MIT, siehe [LICENSE](LICENSE). Mitgelieferter Code von Drittanbietern und portierter Code behalten ihre Lizenzen; siehe [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Danksagung

Inspiriert von [microsoft/markitdown](https://github.com/microsoft/markitdown) (MIT), dessen Konverter docmelt portiert. Der HTML-Konverter ist eine Portierung von [python-markdownify](https://github.com/matthewwithanm/python-markdownify) (MIT), und der Konverter für Word-Formeln stammt über markitdown aus [dwml](https://github.com/xiilei/dwml) (Apache-2.0). Das Parsen übernehmen [mammoth.js](https://github.com/mwilliamson/mammoth.js), [pdf.js](https://github.com/mozilla/pdf.js), [unpdf](https://github.com/unjs/unpdf), [htmlparser2](https://github.com/fb55/htmlparser2) und [fflate](https://github.com/101arrowz/fflate). Die ausführbaren Dateien werden mit [Bun](https://bun.sh) gebaut.
