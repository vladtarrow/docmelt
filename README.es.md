[English](README.md) | [简体中文](README.zh-CN.md) | **Español** | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# docmelt

**Convierte archivos de Word, PowerPoint, Excel, PDF, HTML, EPUB, notebooks y ZIP en Markdown al estilo de markitdown con un solo ejecutable: sin Python, sin instalación, con un servidor MCP y un skill para agentes incluidos.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml)

![docmelt convirtiendo una factura en PDF y una presentación de PowerPoint a Markdown](docs/demo.svg)

*La imagen de arriba es la salida real de `scripts/render-demo.ts`, que ejecuta docmelt sobre archivos del corpus de prueba.*

En un corpus de prueba público, la salida de docmelt es idéntica byte a byte a la de [markitdown](https://github.com/microsoft/markitdown) en 13 de 25 archivos, y las palabras coinciden en un 99.0% en total (detalles en [Paridad con markitdown](#paridad-con-markitdown)).

## Inicio rápido

Windows (PowerShell):

```powershell
Invoke-WebRequest https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-windows-x64.exe -OutFile docmelt.exe
.\docmelt.exe report.docx -o report.md
```

Linux (en macOS con Apple silicon usa `docmelt-darwin-arm64`):

```sh
curl -fL -o docmelt https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-linux-x64 && chmod +x docmelt
./docmelt report.pdf -o report.md
```

Con Node.js 20 o posterior, sin descargar nada:

```sh
npx -y github:vladtarrow/docmelt report.pptx
```

## Características

- **Un archivo, tres plataformas:** ejecutables para Windows x64, Linux x64 y macOS arm64. Sin Python, sin runtime, funciona sin conexión.
- **Entradas:** DOCX, PPTX, XLSX, PDF (capa de texto), HTML y URLs, CSV/TSV, JSON/JSON Lines, XML con feeds RSS y Atom, EPUB, notebooks de Jupyter, ZIP (todos los archivos compatibles que contenga, de forma recursiva) y metadatos de imágenes (PNG, JPEG, GIF, WebP, BMP, TIFF) sin exiftool.
- **Salida compatible con markitdown:** los mismos encabezados, tablas, marcadores de diapositiva, encabezados de hoja y cabeceras de ZIP, comprobados por una suite de paridad en CI.
- **Opciones de línea de comandos como las de markitdown:** `-o`, `-x/--extension`, `-m/--mime-type`, `-c/--charset`, `--keep-data-uris` y entrada por stdin.
- **Carpetas:** `docmelt ./inbox -o ./inbox-md` convierte todos los archivos compatibles y replica el árbol de carpetas.
- **Las ecuaciones de Word se convierten en LaTeX** (`$$x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}$$`).
- **`--json`** imprime `{source, format, title, markdown, warnings}` para scripts.
- **Servidor MCP:** `docmelt mcp` expone una herramienta, `convert_to_markdown(path_or_url)`, con aislamiento opcional mediante `--root` y `--no-fetch`.
- **El skill para agentes** en [`skills/docmelt/`](skills/docmelt/SKILL.md) indica a los agentes de programación que conviertan los documentos binarios en lugar de leer los bytes en bruto.

### Uso desde agentes de programación

Plugin para Claude Code (skill y servidor MCP; el servidor MCP necesita Node.js 20+):

```
/plugin marketplace add vladtarrow/docmelt
/plugin install docmelt@docmelt
```

Solo el skill, para Claude Code, Codex, Cursor, OpenCode y otros agentes (el instalador necesita Node.js 22.20+):

```sh
npx skills add vladtarrow/docmelt
```

Solo el servidor MCP, con el ejecutable en tu PATH:

```sh
claude mcp add --transport stdio docmelt -- docmelt mcp
codex mcp add docmelt -- docmelt mcp
gemini mcp add -s user docmelt docmelt mcp
opencode mcp add docmelt -- docmelt mcp
```

<details>
<summary>Archivos de configuración para Cursor, VS Code, Claude Desktop, Codex, Gemini CLI y OpenCode</summary>

Cursor (`~/.cursor/mcp.json` o `.cursor/mcp.json`), Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json` en Windows, `~/Library/Application Support/Claude/claude_desktop_config.json` en macOS), Gemini CLI (`~/.gemini/settings.json`) y proyectos de Claude Code (`.mcp.json`):

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"] } } }
```

VS Code / GitHub Copilot (`.mcp.json` en la raíz del workspace o `~/.copilot/mcp-config.json`):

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

Sin el ejecutable, usa `"command": "node"` con `"args": ["/absolute/path/to/docmelt/bin/docmelt.mjs", "mcp"]`. Claude Desktop necesita rutas absolutas.

</details>

### Uso en GitHub Actions

Convierte documentos a Markdown dentro de un flujo de trabajo, por ejemplo antes de indexarlos para RAG. La acción descarga el binario de la versión para el runner (Linux x64, Windows x64, macOS arm64), comprueba su suma SHA-256 y escribe `<output>/<path>.md` para cada coincidencia. Salidas: `output`, `count`, `docmelt` (ruta del ejecutable).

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

## Cómo funciona

docmelt está escrito en TypeScript y se compila con `bun build --compile` en un único ejecutable que incluye el runtime de Bun. Cada formato tiene su propio conversor:

| Formato | Cómo |
| --- | --- |
| DOCX | [mammoth.js](https://github.com/mwilliamson/mammoth.js) a HTML (markitdown usa python-mammoth, del mismo autor) y luego HTML a Markdown; las ecuaciones pasan por un port del módulo OMML a LaTeX de markitdown |
| HTML, EPUB, feeds | Un port en TypeScript de [markdownify](https://github.com/matthewwithanm/python-markdownify) 1.2.4 con las reglas propias de markitdown, sobre [htmlparser2](https://github.com/fb55/htmlparser2) |
| PPTX, XLSX | OOXML leído directamente. Las formas siguen el orden y las reglas de marcadores de posición de python-pptx, y las celdas usan el formato numérico de pandas |
| PDF | [pdf.js](https://github.com/mozilla/pdf.js) (a través de [unpdf](https://github.com/unjs/unpdf)) para la capa de texto. Las líneas y los párrafos se agrupan con los márgenes de pdfminer, y el detector de formularios/tablas de markitdown está portado |
| CSV/TSV | Una transcripción del lector `csv` de CPython |
| ZIP, imágenes | Lector de ZIP propio con límites contra zip bombs; EXIF, XMP, fragmentos de texto PNG y GPS se analizan de forma nativa |

El mismo código se distribuye también como un bundle de Node.js de 3 MB (`bin/docmelt.mjs`), que es lo que ejecutan `npx` y el plugin de Claude Code.

### Paridad con markitdown

[`corpus/files/`](corpus/) contiene 27 documentos de prueba, todos generados por [`bench/make_corpus.py`](bench/make_corpus.py). [`bench/run_markitdown.py`](bench/run_markitdown.py) registró la salida de markitdown 0.1.9 para cada uno, y `bun run parity` (también en CI) compara docmelt con esas referencias. La *similitud* es 2·LCS / (|a|+|b|) sobre las palabras de ambas salidas, tras la normalización Unicode y el paso a minúsculas, descartando la puntuación y la sintaxis Markdown. *Idéntico* significa igual byte a byte.

| Formato | Archivos | Idénticos | Similitud media | Mínima |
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
| Texto, Markdown | 2 | 2/2 | 100.0% | 100.0% |
| **Total** | **25** | **13/25** | **99.0%** | **87.0%** |

Las dos imágenes no se comparan, porque markitdown no imprime nada para las imágenes a menos que exiftool esté instalado. Los resultados por archivo están en [`bench/results/parity.md`](bench/results/parity.md). El corpus es sintético y pequeño; los documentos reales son más desordenados, así que toma estas cifras como una prueba de regresión, no como una garantía.

### Dónde difiere docmelt

Cada una de estas diferencias es intencionada:

- **PDF:** en el archivo de dos columnas, ambas herramientas producen las mismas 1,100 palabras, pero pdfminer sube un párrafo de la parte superior de la columna derecha hasta debajo del título, mientras que docmelt mantiene el orden de dibujo (87.0% de similitud). docmelt tampoco imprime nunca marcadores `(cid:127)` para glifos sin mapear, mantiene las viñetas de las listas en su sitio y separa las páginas con una línea en blanco en lugar de un salto de página.
- **Tablas:** un `|` dentro de una celda se escapa, para que no pueda dividir la celda. Un `<caption>` ya no suprime el separador de encabezado, y una tabla anidada en una celda se aplana a `a / b; c / d` en lugar de repartirse en columnas adicionales.
- **XLSX:** las celdas vacías quedan vacías en lugar de `NaN`, las celdas con error muestran su código (`#DIV/0!`) y los saltos de línea dentro de una celda se convierten en espacios en lugar de un `\n` literal.
- **PPTX:** un salto de línea dentro de un párrafo es un salto de línea en lugar de un carácter de tabulación vertical.
- **JSON, JSON Lines y XML genérico** se envuelven en un bloque de código delimitado. TSV se convierte en una tabla.
- **Notebooks:** el lenguaje del bloque de código se toma de los metadatos del notebook en lugar de ser siempre `python`.
- **Imágenes:** el tamaño, EXIF, GPS y los campos de texto PNG se leen sin exiftool.

## Comparación con alternativas

### Velocidad y memoria frente a markitdown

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

*CLI* es un proceso por archivo, con el arranque y las importaciones incluidos (las importaciones de Python ocupan la mayor parte de los ~13 s de markitdown aquí). *En proceso* es una conversión con la herramienta ya cargada. La memoria pico es el conjunto de trabajo máximo del proceso. Medianas de 2–5 ejecuciones en un portátil con otros programas abiertos, así que tome las proporciones como aproximadas. [`bench/bench.py`](bench/bench.py), [`bench/results/bench.json`](bench/results/bench.json)

### Otras herramientas

| Proyecto | Qué es | En qué es mejor que docmelt |
| --- | --- | --- |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | El original en Python (MIT) que sigue docmelt | Muchas más entradas (Outlook `.msg`, `.xls` antiguo, transcripción de audio, YouTube, Azure Document Intelligence para OCR), descripciones de imágenes con LLM, un sistema de plugins, una API de Python y una comunidad grande |
| [SylphxAI/anymd](https://github.com/SylphxAI/anymd) | Una CLI y servidor MCP en Rust | OCR, audio y vídeo, herramientas MCP de esquema/búsqueda, paquetes para npm, PyPI, Homebrew y Docker. Busca superar la salida de markitdown, no igualarla |
| [muthuishere/anymd](https://github.com/muthuishere/anymd) | Una biblioteca y binario en Go puro | Una API de biblioteca en Go y un binario estático de 15 MB |
| [docling](https://github.com/docling-project/docling), [MinerU](https://github.com/opendatalab/MinerU) | IA de documentos en Python | Modelos de diseño y OCR para escaneos, PDF complejos y tablas; mucho más pesados |
| [pandoc](https://pandoc.org/) | Conversor universal de documentos | Escribe además de leer, con decenas de formatos y un lector de DOCX maduro; no acepta PDF como entrada |

Elige docmelt cuando quieras la salida de markitdown en pipelines o agentes sin un entorno de Python.

## Preguntas frecuentes

**¿Envía mis documentos a algún sitio?** No. La conversión se ejecuta localmente. El único acceso a la red es para descargar una URL que tú pases, o una que pida un cliente MCP. No hay telemetría. Consulta [SECURITY.md](SECURITY.md).

**¿Es seguro dar el servidor MCP a un agente?** Puede leer cualquier archivo que el proceso pueda leer y descargar cualquier URL. Usa `docmelt mcp --root <project folder> --no-fetch` para restringirlo. El texto convertido puede contener inyecciones de prompts; docmelt no las filtra.

**¿PDF escaneados?** docmelt solo lee la capa de texto. Las páginas escaneadas no producen texto y generan una advertencia, porque no hay OCR en v0.1.

**¿Por qué el ejecutable es tan grande?** Contiene el runtime de JavaScript Bun: unos 96 MB en Windows, 92 MB en Linux y 64 MB en macOS, o 24–38 MB comprimido. Como comparación, un venv de Python con `markitdown[all]` ocupaba 281 MB en la máquina de benchmark. El bundle de Node.js ocupa 3 MB.

**¿Qué no está soportado?** Los archivos binarios antiguos de Office (`.doc`, `.xls`, `.ppt`), Outlook `.msg`, audio, vídeo, OCR y PDF protegidos con contraseña.

**La redirección de PowerShell estropea el texto.** Windows PowerShell 5.1 vuelve a codificar la salida redirigida con `>`. Usa `-o file.md` en su lugar.

## Contribuir

Los issues y pull requests son bienvenidos. [CONTRIBUTING.md](CONTRIBUTING.md) explica el corpus, las referencias de paridad y las pruebas (`bun test`, `bun run parity`).

## Licencia

MIT, consulta [LICENSE](LICENSE). El código de terceros incluido y el código portado mantienen sus licencias; consulta [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Créditos

Inspirado en [microsoft/markitdown](https://github.com/microsoft/markitdown) (MIT), cuyos conversores porta docmelt. El conversor de HTML es un port de [python-markdownify](https://github.com/matthewwithanm/python-markdownify) (MIT), y el conversor de ecuaciones de Word viene de [dwml](https://github.com/xiilei/dwml) (Apache-2.0) a través de markitdown. El análisis lo hacen [mammoth.js](https://github.com/mwilliamson/mammoth.js), [pdf.js](https://github.com/mozilla/pdf.js), [unpdf](https://github.com/unjs/unpdf), [htmlparser2](https://github.com/fb55/htmlparser2) y [fflate](https://github.com/101arrowz/fflate). Los ejecutables se compilan con [Bun](https://bun.sh).
