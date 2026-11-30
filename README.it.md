[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | **Italiano** | [Português](README.pt-BR.md)

# docmelt

**Converte file Word, PowerPoint, Excel, PDF, HTML, EPUB, notebook e ZIP in Markdown nello stile di markitdown con un solo eseguibile: niente Python, niente installazione, con un server MCP e una skill per agenti integrati.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml)

![docmelt che converte in Markdown una fattura PDF e una presentazione PowerPoint](docs/demo.svg)

*L'immagine qui sopra è l'output reale di `scripts/render-demo.ts`, che esegue docmelt sui file del corpus di test.*

Su un corpus di test pubblico, l'output di docmelt è identico byte per byte a quello di [markitdown](https://github.com/microsoft/markitdown) per 13 file su 25, e le parole coincidono al 99.0% nel complesso (dettagli in [Parità con markitdown](#parità-con-markitdown)).

## Avvio rapido

Windows (PowerShell):

```powershell
Invoke-WebRequest https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-windows-x64.exe -OutFile docmelt.exe
.\docmelt.exe report.docx -o report.md
```

Linux (su macOS con Apple silicon usa `docmelt-darwin-arm64`):

```sh
curl -fL -o docmelt https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-linux-x64 && chmod +x docmelt
./docmelt report.pdf -o report.md
```

Con Node.js 20 o successivo, senza scaricare nulla:

```sh
npx -y github:vladtarrow/docmelt report.pptx
```

## Funzionalità

- **Un file, tre piattaforme:** eseguibili per Windows x64, Linux x64 e macOS arm64. Niente Python, nessun runtime, funziona offline.
- **Input:** DOCX, PPTX, XLSX, PDF (livello di testo), HTML e URL, CSV/TSV, JSON/JSON Lines, XML con feed RSS e Atom, EPUB, notebook Jupyter, ZIP (ogni file supportato al suo interno, ricorsivamente) e metadati delle immagini (PNG, JPEG, GIF, WebP, BMP, TIFF) senza exiftool.
- **Output compatibile con markitdown:** stessi titoli, tabelle, marcatori delle slide, titoli dei fogli e intestazioni ZIP, verificati da una suite di parità nella CI.
- **Opzioni da riga di comando come quelle di markitdown:** `-o`, `-x/--extension`, `-m/--mime-type`, `-c/--charset`, `--keep-data-uris` e input da stdin.
- **Cartelle:** `docmelt ./inbox -o ./inbox-md` converte ogni file supportato e replica l'albero delle cartelle.
- **Le equazioni di Word diventano LaTeX** (`$$x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}$$`).
- **`--json`** stampa `{source, format, title, markdown, warnings}` per gli script.
- **Server MCP:** `docmelt mcp` espone un solo strumento, `convert_to_markdown(path_or_url)`, con sandboxing opzionale tramite `--root` e `--no-fetch`.
- **Skill per agenti** in [`skills/docmelt/`](skills/docmelt/SKILL.md): indica agli agenti di programmazione di convertire i documenti binari invece di leggerne i byte grezzi.

### Uso dagli agenti di programmazione

Plugin per Claude Code (skill e server MCP; il server MCP richiede Node.js 20+):

```
/plugin marketplace add vladtarrow/docmelt
/plugin install docmelt@docmelt
```

Solo la skill, per Claude Code, Codex, Cursor, OpenCode e altri agenti (l'installer richiede Node.js 22.20+):

```sh
npx skills add vladtarrow/docmelt
```

Solo il server MCP, con l'eseguibile nel PATH:

```sh
claude mcp add --transport stdio docmelt -- docmelt mcp
codex mcp add docmelt -- docmelt mcp
gemini mcp add -s user docmelt docmelt mcp
opencode mcp add docmelt -- docmelt mcp
```

<details>
<summary>File di configurazione per Cursor, VS Code, Claude Desktop, Codex, Gemini CLI e OpenCode</summary>

Cursor (`~/.cursor/mcp.json` o `.cursor/mcp.json`), Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json` su Windows, `~/Library/Application Support/Claude/claude_desktop_config.json` su macOS), Gemini CLI (`~/.gemini/settings.json`) e progetti Claude Code (`.mcp.json`):

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"] } } }
```

VS Code / GitHub Copilot (`.mcp.json` nella radice del workspace o `~/.copilot/mcp-config.json`):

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

Senza l'eseguibile, usa `"command": "node"` con `"args": ["/absolute/path/to/docmelt/bin/docmelt.mjs", "mcp"]`. Claude Desktop richiede percorsi assoluti.

</details>

### Uso in GitHub Actions

Converte i documenti in Markdown in un workflow, per esempio prima di indicizzarli per il RAG. L'action scarica il binario della release per il runner (Linux x64, Windows x64, macOS arm64), verifica la somma SHA-256 e scrive `<output>/<path>.md` per ogni corrispondenza. Output: `output`, `count`, `docmelt` (percorso dell'eseguibile).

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

## Come funziona

docmelt è scritto in TypeScript e compilato con `bun build --compile` in un unico eseguibile che incorpora il runtime Bun. Ogni formato ha il suo convertitore:

| Formato | Come |
| --- | --- |
| DOCX | [mammoth.js](https://github.com/mwilliamson/mammoth.js) verso HTML (markitdown usa python-mammoth, dello stesso autore), poi da HTML a Markdown; le equazioni passano per un port del modulo OMML-to-LaTeX di markitdown |
| HTML, EPUB, feed | Un port in TypeScript di [markdownify](https://github.com/matthewwithanm/python-markdownify) 1.2.4 con le regole personalizzate di markitdown, basato su [htmlparser2](https://github.com/fb55/htmlparser2) |
| PPTX, XLSX | OOXML letto direttamente. Le forme seguono l'ordinamento e le regole dei segnaposto di python-pptx, e le celle usano la formattazione numerica di pandas |
| PDF | [pdf.js](https://github.com/mozilla/pdf.js) (tramite [unpdf](https://github.com/unjs/unpdf)) per il livello di testo. Righe e paragrafi sono raggruppati con i margini di pdfminer, e il rilevatore di moduli/tabelle di markitdown è stato portato |
| CSV/TSV | Una trascrizione del lettore `csv` di CPython |
| ZIP, immagini | Lettore ZIP proprio con limiti contro le zip bomb; EXIF, XMP, chunk di testo PNG e GPS analizzati nativamente |

Lo stesso codice è distribuito anche come bundle Node.js da 3 MB (`bin/docmelt.mjs`), che è ciò che eseguono `npx` e il plugin per Claude Code.

### Parità con markitdown

[`corpus/files/`](corpus/) contiene 27 documenti di test, tutti generati da [`bench/make_corpus.py`](bench/make_corpus.py). [`bench/run_markitdown.py`](bench/run_markitdown.py) ha registrato l'output di markitdown 0.1.9 per ciascuno, e `bun run parity` (eseguito anche nella CI) confronta docmelt con questi riferimenti. La *somiglianza* è 2·LCS / (|a|+|b|) calcolata sulle parole di entrambi gli output, dopo la normalizzazione Unicode e la conversione in minuscolo, escludendo punteggiatura e sintassi Markdown. *Identico* significa uguale byte per byte.

| Formato | File | Identici | Somiglianza media | Minima |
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
| Testo, Markdown | 2 | 2/2 | 100.0% | 100.0% |
| **Totale** | **25** | **13/25** | **99.0%** | **87.0%** |

Le due immagini non vengono confrontate, perché markitdown non stampa nulla per le immagini se exiftool non è installato. I risultati per singolo file sono in [`bench/results/parity.md`](bench/results/parity.md). Il corpus è sintetico e piccolo; i documenti reali sono più disordinati, quindi considera queste cifre come un test di regressione, non come una garanzia.

### Dove docmelt si discosta

Ognuna di queste differenze è voluta:

- **PDF:** sul file a due colonne, entrambi gli strumenti producono le stesse 1,100 parole, ma pdfminer sposta un paragrafo dalla cima della colonna destra subito sotto il titolo, mentre docmelt mantiene l'ordine di disegno (somiglianza 87.0%). Inoltre docmelt non stampa mai segnaposto `(cid:127)` per i glifi non mappati, lascia i punti elenco al loro posto e separa le pagine con una riga vuota invece che con un form feed.
- **Tabelle:** un `|` all'interno di una cella viene escapato, quindi non può dividere la cella. Un `<caption>` non sopprime più il separatore dell'intestazione, e una tabella annidata in una cella viene appiattita in `a / b; c / d` invece di essere distribuita su colonne aggiuntive.
- **XLSX:** le celle vuote restano vuote invece di `NaN`, le celle con errore mostrano il loro codice (`#DIV/0!`), e gli a capo all'interno di una cella diventano spazi invece di un `\n` letterale.
- **PPTX:** un a capo all'interno di un paragrafo è un newline invece di un carattere di tabulazione verticale.
- **JSON, JSON Lines, XML generico** vengono racchiusi in un blocco di codice delimitato. TSV diventa una tabella.
- **Notebook:** il linguaggio del blocco di codice viene dai metadati del notebook invece di essere sempre `python`.
- **Immagini:** dimensioni, EXIF, GPS e campi di testo PNG vengono letti senza exiftool.

## Confronto con le alternative

### Velocità e memoria rispetto a markitdown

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

*CLI* è un processo per file, avvio e import inclusi (qui gli import di Python occupano gran parte dei ~13 s di markitdown). *Nel processo* è una conversione con lo strumento già caricato. La memoria di picco è il working set massimo del processo. Mediane di 2–5 esecuzioni su un portatile con altri programmi aperti: i rapporti sono indicativi. [`bench/bench.py`](bench/bench.py), [`bench/results/bench.json`](bench/results/bench.json)

### Altri strumenti

| Progetto | Che cos'è | Dove è migliore di docmelt |
| --- | --- | --- |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | L'originale in Python (MIT) che docmelt segue | Molti più input (Outlook `.msg`, vecchi `.xls`, trascrizione audio, YouTube, Azure Document Intelligence per l'OCR), didascalie delle immagini tramite LLM, un sistema di plugin, un'API Python e una grande comunità |
| [SylphxAI/anymd](https://github.com/SylphxAI/anymd) | Una CLI e un server MCP in Rust | OCR, audio e video, strumenti MCP per struttura/ricerca, pacchetti per npm, PyPI, Homebrew e Docker. Punta a superare l'output di markitdown, non a riprodurlo |
| [muthuishere/anymd](https://github.com/muthuishere/anymd) | Una libreria e un binario in puro Go | Un'API di libreria Go e un binario statico da 15 MB |
| [docling](https://github.com/docling-project/docling), [MinerU](https://github.com/opendatalab/MinerU) | Document AI in Python | Modelli di layout e OCR per scansioni, PDF complessi e tabelle; molto più pesanti |
| [pandoc](https://pandoc.org/) | Convertitore di documenti universale | Scrive oltre a leggere, con decine di formati e un lettore DOCX maturo; nessun input PDF |

Scegli docmelt quando vuoi l'output di markitdown in pipeline o agenti senza un ambiente Python.

## FAQ

**Invia i miei documenti da qualche parte?** No. La conversione avviene in locale. L'unico accesso alla rete è il download di un URL che passi tu, o di uno richiesto da un client MCP. Non c'è telemetria. Vedi [SECURITY.md](SECURITY.md).

**È sicuro dare il server MCP a un agente?** Può leggere qualsiasi file che il processo può leggere e scaricare qualsiasi URL. Usa `docmelt mcp --root <project folder> --no-fetch` per limitarlo. Il testo convertito può contenere prompt injection; docmelt non le filtra.

**PDF scansionati?** docmelt legge solo il livello di testo. Le pagine scansionate non producono testo e generano un avviso, perché nella v0.1 non c'è OCR.

**Perché l'eseguibile è così grande?** Contiene il runtime JavaScript Bun: circa 96 MB su Windows, 92 MB su Linux e 64 MB su macOS, o 24–38 MB compresso. Per confronto, un venv Python con `markitdown[all]` occupava 281 MB sulla macchina del benchmark. Il bundle Node.js è di 3 MB.

**Cosa non è supportato?** I vecchi file binari di Office (`.doc`, `.xls`, `.ppt`), Outlook `.msg`, audio, video, OCR e PDF protetti da password.

**Il reindirizzamento di PowerShell rovina il testo.** Windows PowerShell 5.1 ricodifica l'output reindirizzato con `>`. Usa invece `-o file.md`.

## Contribuire

Issue e pull request sono benvenute. [CONTRIBUTING.md](CONTRIBUTING.md) spiega il corpus, i riferimenti di parità e i test (`bun test`, `bun run parity`).

## Licenza

MIT, vedi [LICENSE](LICENSE). Il codice di terze parti incluso e il codice portato mantengono le proprie licenze; vedi [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Riconoscimenti

Ispirato a [microsoft/markitdown](https://github.com/microsoft/markitdown) (MIT), di cui docmelt porta i convertitori. Il convertitore HTML è un port di [python-markdownify](https://github.com/matthewwithanm/python-markdownify) (MIT), e il convertitore delle equazioni di Word deriva da [dwml](https://github.com/xiilei/dwml) (Apache-2.0) tramite markitdown. Il parsing è affidato a [mammoth.js](https://github.com/mwilliamson/mammoth.js), [pdf.js](https://github.com/mozilla/pdf.js), [unpdf](https://github.com/unjs/unpdf), [htmlparser2](https://github.com/fb55/htmlparser2) e [fflate](https://github.com/101arrowz/fflate). Gli eseguibili sono compilati con [Bun](https://bun.sh).
