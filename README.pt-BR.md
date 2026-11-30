[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | **Português**

# docmelt

**Converte arquivos Word, PowerPoint, Excel, PDF, HTML, EPUB, notebooks e ZIP em Markdown no estilo do markitdown com um único executável: sem Python, sem instalação, com um servidor MCP e uma skill para agentes já incluídos.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml)

![docmelt convertendo uma fatura em PDF e uma apresentação do PowerPoint para Markdown](docs/demo.svg)

*A imagem acima é a saída real de `scripts/render-demo.ts`, que executa o docmelt em arquivos do corpus de teste.*

Em um corpus de teste público, a saída do docmelt é idêntica byte a byte à do [markitdown](https://github.com/microsoft/markitdown) em 13 de 25 arquivos, e as palavras coincidem em 99.0% no total (detalhes em [Paridade com o markitdown](#paridade-com-o-markitdown)).

## Início rápido

Windows (PowerShell):

```powershell
Invoke-WebRequest https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-windows-x64.exe -OutFile docmelt.exe
.\docmelt.exe report.docx -o report.md
```

Linux (no macOS com Apple silicon use `docmelt-darwin-arm64`):

```sh
curl -fL -o docmelt https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-linux-x64 && chmod +x docmelt
./docmelt report.pdf -o report.md
```

Com Node.js 20 ou mais recente, sem baixar nada:

```sh
npx -y github:vladtarrow/docmelt report.pptx
```

## Recursos

- **Um arquivo, três plataformas:** executáveis para Windows x64, Linux x64 e macOS arm64. Sem Python, sem runtime, funciona offline.
- **Entradas:** DOCX, PPTX, XLSX, PDF (camada de texto), HTML e URLs, CSV/TSV, JSON/JSON Lines, XML com feeds RSS e Atom, EPUB, notebooks Jupyter, ZIP (todos os arquivos suportados dentro dele, recursivamente) e metadados de imagens (PNG, JPEG, GIF, WebP, BMP, TIFF) sem exiftool.
- **Saída compatível com o markitdown:** os mesmos títulos, tabelas, marcadores de slide, títulos de planilha e cabeçalhos de ZIP, verificados por uma suíte de paridade no CI.
- **Opções de linha de comando como as do markitdown:** `-o`, `-x/--extension`, `-m/--mime-type`, `-c/--charset`, `--keep-data-uris` e entrada via stdin.
- **Pastas:** `docmelt ./inbox -o ./inbox-md` converte todos os arquivos suportados e reproduz a árvore de pastas.
- **Equações do Word viram LaTeX** (`$$x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}$$`).
- **`--json`** imprime `{source, format, title, markdown, warnings}` para uso em scripts.
- **Servidor MCP:** `docmelt mcp` expõe uma ferramenta, `convert_to_markdown(path_or_url)`, com isolamento opcional via `--root` e `--no-fetch`.
- **Skill para agentes** em [`skills/docmelt/`](skills/docmelt/SKILL.md) orienta agentes de programação a converter documentos binários em vez de ler os bytes brutos.

### Uso a partir de agentes de programação

Plugin para Claude Code (skill e servidor MCP; o servidor MCP precisa de Node.js 20+):

```
/plugin marketplace add vladtarrow/docmelt
/plugin install docmelt@docmelt
```

Apenas a skill, para Claude Code, Codex, Cursor, OpenCode e outros agentes (o instalador precisa de Node.js 22.20+):

```sh
npx skills add vladtarrow/docmelt
```

Apenas o servidor MCP, com o executável no seu PATH:

```sh
claude mcp add --transport stdio docmelt -- docmelt mcp
codex mcp add docmelt -- docmelt mcp
gemini mcp add -s user docmelt docmelt mcp
opencode mcp add docmelt -- docmelt mcp
```

<details>
<summary>Arquivos de configuração para Cursor, VS Code, Claude Desktop, Codex, Gemini CLI e OpenCode</summary>

Cursor (`~/.cursor/mcp.json` ou `.cursor/mcp.json`), Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json` no Windows, `~/Library/Application Support/Claude/claude_desktop_config.json` no macOS), Gemini CLI (`~/.gemini/settings.json`) e projetos do Claude Code (`.mcp.json`):

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"] } } }
```

VS Code / GitHub Copilot (`.mcp.json` na raiz do workspace ou `~/.copilot/mcp-config.json`):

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

Sem o executável, use `"command": "node"` com `"args": ["/absolute/path/to/docmelt/bin/docmelt.mjs", "mcp"]`. O Claude Desktop precisa de caminhos absolutos.

</details>

### Uso no GitHub Actions

Converte documentos para Markdown em um workflow, por exemplo antes de indexá-los para RAG. A action baixa o binário da release para o runner (Linux x64, Windows x64, macOS arm64), confere a soma SHA-256 e grava `<output>/<path>.md` para cada correspondência. Saídas: `output`, `count`, `docmelt` (caminho do executável).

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

## Como funciona

O docmelt é escrito em TypeScript e compilado com `bun build --compile` em um único executável, que embute o runtime do Bun. Cada formato tem seu próprio conversor:

| Formato | Como |
| --- | --- |
| DOCX | [mammoth.js](https://github.com/mwilliamson/mammoth.js) para HTML (o markitdown usa python-mammoth, do mesmo autor) e depois HTML para Markdown; as equações passam por um port do módulo OMML-para-LaTeX do markitdown |
| HTML, EPUB, feeds | Um port em TypeScript do [markdownify](https://github.com/matthewwithanm/python-markdownify) 1.2.4 com as regras personalizadas do markitdown, sobre o [htmlparser2](https://github.com/fb55/htmlparser2) |
| PPTX, XLSX | OOXML lido diretamente. As formas seguem a ordenação e as regras de placeholder do python-pptx, e as células usam a formatação numérica do pandas |
| PDF | [pdf.js](https://github.com/mozilla/pdf.js) (via [unpdf](https://github.com/unjs/unpdf)) para a camada de texto. Linhas e parágrafos são agrupados com as margens do pdfminer, e o detector de formulários/tabelas do markitdown foi portado |
| CSV/TSV | Uma transcrição do leitor `csv` do CPython |
| ZIP, imagens | Leitor de ZIP próprio com limites contra zip bombs; EXIF, XMP, chunks de texto PNG e GPS lidos nativamente |

O mesmo código também é distribuído como um bundle Node.js de 3 MB (`bin/docmelt.mjs`), que é o que o `npx` e o plugin do Claude Code executam.

### Paridade com o markitdown

[`corpus/files/`](corpus/) contém 27 documentos de teste, todos gerados por [`bench/make_corpus.py`](bench/make_corpus.py). [`bench/run_markitdown.py`](bench/run_markitdown.py) registrou a saída do markitdown 0.1.9 para cada um, e `bun run parity` (também no CI) compara o docmelt com essas referências. *Similaridade* é 2·LCS / (|a|+|b|) sobre as palavras das duas saídas, após normalização Unicode e conversão para minúsculas, descartando pontuação e sintaxe Markdown. *Idêntico* significa igual byte a byte.

| Formato | Arquivos | Idênticos | Similaridade média | Mínima |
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

As duas imagens não são comparadas, porque o markitdown não imprime nada para imagens a menos que o exiftool esteja instalado. Os resultados por arquivo estão em [`bench/results/parity.md`](bench/results/parity.md). O corpus é sintético e pequeno; documentos reais são mais bagunçados, então trate esses números como um teste de regressão, não como uma garantia.

### Onde o docmelt é diferente

Cada uma destas diferenças é intencional:

- **PDF:** no arquivo de duas colunas, as duas ferramentas produzem as mesmas 1,100 palavras, mas o pdfminer move um parágrafo do topo da coluna direita para logo abaixo do título, enquanto o docmelt mantém a ordem de desenho (87.0% de similaridade). O docmelt também nunca imprime placeholders `(cid:127)` para glifos sem mapeamento, mantém os marcadores de lista no lugar e separa as páginas com uma linha em branco em vez de um form feed.
- **Tabelas:** um `|` dentro de uma célula é escapado, para que não divida a célula. Um `<caption>` não suprime mais o separador do cabeçalho, e uma tabela aninhada em uma célula é achatada para `a / b; c / d` em vez de se espalhar por colunas extras.
- **XLSX:** células vazias ficam vazias em vez de `NaN`, células com erro mostram o código (`#DIV/0!`) e quebras de linha dentro de uma célula viram espaços em vez de um `\n` literal.
- **PPTX:** uma quebra de linha dentro de um parágrafo vira uma nova linha em vez de um caractere de tabulação vertical.
- **JSON, JSON Lines, XML genérico** são colocados em um bloco de código cercado. TSV vira uma tabela.
- **Notebooks:** a linguagem do bloco de código vem dos metadados do notebook em vez de ser sempre `python`.
- **Imagens:** tamanho, EXIF, GPS e campos de texto PNG são lidos sem exiftool.

## Comparação com alternativas

### Velocidade e memória em relação ao markitdown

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

*CLI* é um processo por arquivo, incluindo inicialização e importações (as importações do Python ocupam a maior parte dos ~13 s do markitdown aqui). *No processo* é uma conversão com a ferramenta já carregada. O pico de memória é o working set máximo do processo. Medianas de 2–5 execuções em um notebook com outros programas abertos, então trate as proporções como aproximadas. [`bench/bench.py`](bench/bench.py), [`bench/results/bench.json`](bench/results/bench.json)

### Outras ferramentas

| Projeto | O que é | Onde é melhor que o docmelt |
| --- | --- | --- |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | O original em Python (MIT) que o docmelt segue | Muito mais entradas (Outlook `.msg`, `.xls` antigo, transcrição de áudio, YouTube, Azure Document Intelligence para OCR), legendas de imagens por LLM, um sistema de plugins, uma API Python e uma comunidade grande |
| [SylphxAI/anymd](https://github.com/SylphxAI/anymd) | Uma CLI e servidor MCP em Rust | OCR, áudio e vídeo, ferramentas MCP de estrutura/busca, pacotes para npm, PyPI, Homebrew e Docker. O objetivo é superar a saída do markitdown, não reproduzi-la |
| [muthuishere/anymd](https://github.com/muthuishere/anymd) | Uma biblioteca e binário em Go puro | Uma API de biblioteca Go e um binário estático de 15 MB |
| [docling](https://github.com/docling-project/docling), [MinerU](https://github.com/opendatalab/MinerU) | IA para documentos em Python | Modelos de layout e OCR para digitalizações, PDFs complexos e tabelas; bem mais pesados |
| [pandoc](https://pandoc.org/) | Conversor universal de documentos | Escreve além de ler, com dezenas de formatos e um leitor de DOCX maduro; sem entrada de PDF |

Escolha o docmelt quando quiser a saída do markitdown em pipelines ou agentes sem um ambiente Python.

## Perguntas frequentes

**Ele envia meus documentos para algum lugar?** Não. A conversão é feita localmente. O único acesso à rede é para buscar uma URL que você passa, ou uma que um cliente MCP solicita. Não há telemetria. Veja [SECURITY.md](SECURITY.md).

**É seguro dar o servidor MCP a um agente?** Ele pode ler qualquer arquivo que o processo consiga ler e buscar qualquer URL. Use `docmelt mcp --root <project folder> --no-fetch` para restringi-lo. O texto convertido pode conter prompt injections; o docmelt não as filtra.

**PDFs digitalizados?** O docmelt lê apenas a camada de texto. Páginas digitalizadas não produzem texto e geram um aviso, porque não há OCR na v0.1.

**Por que o executável é tão grande?** Ele contém o runtime JavaScript do Bun: cerca de 96 MB no Windows, 92 MB no Linux e 64 MB no macOS, ou 24–38 MB compactado. Para comparação, um venv Python com `markitdown[all]` tinha 281 MB na máquina do benchmark. O bundle Node.js tem 3 MB.

**O que não é suportado?** Arquivos binários antigos do Office (`.doc`, `.xls`, `.ppt`), Outlook `.msg`, áudio, vídeo, OCR e PDFs protegidos por senha.

**O redirecionamento do PowerShell embaralha o texto.** O Windows PowerShell 5.1 recodifica a saída redirecionada com `>`. Use `-o file.md` em vez disso.

## Como contribuir

Issues e pull requests são bem-vindos. O [CONTRIBUTING.md](CONTRIBUTING.md) explica o corpus, as referências de paridade e os testes (`bun test`, `bun run parity`).

## Licença

MIT, veja [LICENSE](LICENSE). O código de terceiros incluído e o código portado mantêm suas licenças; veja [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Créditos

Inspirado no [microsoft/markitdown](https://github.com/microsoft/markitdown) (MIT), cujos conversores o docmelt porta. O conversor de HTML é um port do [python-markdownify](https://github.com/matthewwithanm/python-markdownify) (MIT), e o conversor de equações do Word vem do [dwml](https://github.com/xiilei/dwml) (Apache-2.0) via markitdown. A análise é feita por [mammoth.js](https://github.com/mwilliamson/mammoth.js), [pdf.js](https://github.com/mozilla/pdf.js), [unpdf](https://github.com/unjs/unpdf), [htmlparser2](https://github.com/fb55/htmlparser2) e [fflate](https://github.com/101arrowz/fflate). Os executáveis são gerados com [Bun](https://bun.sh).
