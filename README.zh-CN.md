[English](README.md) | **简体中文** | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# docmelt

**用一个可执行文件把 Word、PowerPoint、Excel、PDF、HTML、EPUB、notebook 和 ZIP 文件转换成 markitdown 风格的 Markdown：不需要 Python，不需要安装，内置 MCP 服务器和 agent skill。**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml)

![docmelt 将一张 PDF 发票和一份 PowerPoint 演示文稿转换为 Markdown](docs/demo.svg)

*上图是 `scripts/render-demo.ts` 的真实输出，该脚本用 docmelt 转换测试语料库中的文件。*

在一个公开的测试语料库上，docmelt 对 25 个文件中的 13 个的输出与 [markitdown](https://github.com/microsoft/markitdown) 逐字节相同，整体词语匹配率为 99.0%（详见[与 markitdown 的一致性](#与-markitdown-的一致性)）。

## 快速上手

Windows（PowerShell）：

```powershell
Invoke-WebRequest https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-windows-x64.exe -OutFile docmelt.exe
.\docmelt.exe report.docx -o report.md
```

Linux（Apple silicon 的 macOS 请使用 `docmelt-darwin-arm64`）：

```sh
curl -fL -o docmelt https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-linux-x64 && chmod +x docmelt
./docmelt report.pdf -o report.md
```

如果有 Node.js 20 或更新版本，则无需下载：

```sh
npx -y github:vladtarrow/docmelt report.pptx
```

## 功能

- **一个文件，三个平台：** 提供 Windows x64、Linux x64 和 macOS arm64 可执行文件。不需要 Python，不需要运行时，可离线使用。
- **输入格式：** DOCX、PPTX、XLSX、PDF（文本层）、HTML 和 URL、CSV/TSV、JSON/JSON Lines、XML（包括 RSS 和 Atom feed）、EPUB、Jupyter notebook、ZIP（递归处理其中所有受支持的文件），以及图片元数据（PNG、JPEG、GIF、WebP、BMP、TIFF），无需 exiftool。
- **与 markitdown 兼容的输出：** 标题、表格、幻灯片标记、工作表标题和 ZIP 头与 markitdown 相同，由 CI 中的一致性测试套件检查。
- **与 markitdown 类似的命令行参数：** `-o`、`-x/--extension`、`-m/--mime-type`、`-c/--charset`、`--keep-data-uris`，以及标准输入。
- **文件夹：** `docmelt ./inbox -o ./inbox-md` 会转换所有受支持的文件，并保持相同的目录结构。
- **Word 公式转为 LaTeX**（`$$x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}$$`）。
- **`--json`** 输出 `{source, format, title, markdown, warnings}`，便于脚本使用。
- **MCP 服务器：** `docmelt mcp` 提供一个工具 `convert_to_markdown(path_or_url)`，可选用 `--root` 沙箱限制和 `--no-fetch`。
- **Agent skill** 位于 [`skills/docmelt/`](skills/docmelt/SKILL.md)，它让编程 agent 先转换二进制文档，而不是直接读取原始字节。

### 在编程 agent 中使用

Claude Code 插件（包含 skill 和 MCP 服务器；MCP 服务器需要 Node.js 20+）：

```
/plugin marketplace add vladtarrow/docmelt
/plugin install docmelt@docmelt
```

仅安装 skill，适用于 Claude Code、Codex、Cursor、OpenCode 和其他 agent（安装程序需要 Node.js 22.20+）：

```sh
npx skills add vladtarrow/docmelt
```

仅使用 MCP 服务器，需要可执行文件位于 PATH 中：

```sh
claude mcp add --transport stdio docmelt -- docmelt mcp
codex mcp add docmelt -- docmelt mcp
gemini mcp add -s user docmelt docmelt mcp
opencode mcp add docmelt -- docmelt mcp
```

<details>
<summary>Cursor、VS Code、Claude Desktop、Codex、Gemini CLI 和 OpenCode 的配置文件</summary>

Cursor（`~/.cursor/mcp.json` 或 `.cursor/mcp.json`）、Claude Desktop（Windows 上为 `%APPDATA%\Claude\claude_desktop_config.json`，macOS 上为 `~/Library/Application Support/Claude/claude_desktop_config.json`）、Gemini CLI（`~/.gemini/settings.json`）以及 Claude Code 项目（`.mcp.json`）：

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"] } } }
```

VS Code / GitHub Copilot（工作区根目录下的 `.mcp.json` 或 `~/.copilot/mcp-config.json`）：

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"], "tools": ["*"] } } }
```

Codex CLI（`~/.codex/config.toml`）：

```toml
[mcp_servers.docmelt]
command = "docmelt"
args = ["mcp"]
```

OpenCode（`opencode.json`）：

```json
{ "mcp": { "servers": { "docmelt": { "type": "local", "command": ["docmelt", "mcp"] } } } }
```

如果没有可执行文件，可使用 `"command": "node"` 和 `"args": ["/absolute/path/to/docmelt/bin/docmelt.mjs", "mcp"]`。Claude Desktop 需要绝对路径。

</details>

### 在 GitHub Actions 中使用

在工作流中把文档转换成 Markdown，例如在为 RAG 建立索引之前。该 Action 会下载适合当前运行器的发布版二进制文件（Linux x64、Windows x64、macOS arm64），校验 SHA-256，并为每个匹配的文件写出 `<output>/<path>.md`。输出：`output`、`count`、`docmelt`（可执行文件路径）。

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

## 工作原理

docmelt 用 TypeScript 编写，通过 `bun build --compile` 编译为单个可执行文件，其中内嵌了 Bun 运行时。每种格式都有自己的转换器：

| 格式 | 实现方式 |
| --- | --- |
| DOCX | 用 [mammoth.js](https://github.com/mwilliamson/mammoth.js) 转为 HTML（markitdown 使用同一作者的 python-mammoth），再由 HTML 转为 Markdown；公式经由 markitdown 的 OMML 转 LaTeX 模块的移植版处理 |
| HTML、EPUB、feed | [markdownify](https://github.com/matthewwithanm/python-markdownify) 1.2.4 的 TypeScript 移植版，加上 markitdown 的自定义规则，基于 [htmlparser2](https://github.com/fb55/htmlparser2) |
| PPTX、XLSX | 直接读取 OOXML。形状遵循 python-pptx 的排序和占位符规则，单元格使用 pandas 的数字格式 |
| PDF | 用 [pdf.js](https://github.com/mozilla/pdf.js)（通过 [unpdf](https://github.com/unjs/unpdf)）读取文本层。行和段落按 pdfminer 的边距参数分组，并移植了 markitdown 的表单/表格检测器 |
| CSV/TSV | CPython `csv` 读取器的逐行转写 |
| ZIP、图片 | 自有的 ZIP 读取器，带有 zip 炸弹限制；EXIF、XMP、PNG 文本块和 GPS 均为原生解析 |

同一份代码也以 3 MB 的 Node.js 包（`bin/docmelt.mjs`）发布，`npx` 和 Claude Code 插件运行的就是它。

### 与 markitdown 的一致性

[`corpus/files/`](corpus/) 中有 27 个测试文档，全部由 [`bench/make_corpus.py`](bench/make_corpus.py) 生成。[`bench/run_markitdown.py`](bench/run_markitdown.py) 记录了 markitdown 0.1.9 对每个文档的输出，`bun run parity`（CI 中也会运行）将 docmelt 的输出与这些参考结果对比。*相似度* 为 2·LCS / (|a|+|b|)，基于两份输出的词语计算，计算前先做 Unicode 规范化和小写转换，并去掉标点和 Markdown 语法。*相同* 表示逐字节相等。

| 格式 | 文件数 | 相同 | 平均相似度 | 最低 |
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
| 文本、Markdown | 2 | 2/2 | 100.0% | 100.0% |
| **全部** | **25** | **13/25** | **99.0%** | **87.0%** |

两张图片没有参与对比，因为在未安装 exiftool 时 markitdown 对图片不输出任何内容。每个文件的结果见 [`bench/results/parity.md`](bench/results/parity.md)。该语料库是合成的，规模也小；真实文档会更杂乱，因此请把这些数字当作回归测试，而不是保证。

### docmelt 的不同之处

以下差异都是有意为之：

- **PDF：** 在双栏文件上，两个工具输出的都是同样的 1,100 个词，但 pdfminer 会把右栏顶部的一段移到标题下方，而 docmelt 保持绘制顺序（相似度 87.0%）。docmelt 也从不为未映射的字形输出 `(cid:127)` 占位符，会保留列表项目符号的位置，并用空行而不是换页符分隔页面。
- **表格：** 单元格内的 `|` 会被转义，因此不会拆分单元格。`<caption>` 不再导致表头分隔线被省略，嵌套在单元格中的表格会被展平为 `a / b; c / d`，而不是铺开到额外的列中。
- **XLSX：** 空单元格保持为空，而不是 `NaN`；错误单元格显示其错误代码（`#DIV/0!`）；单元格内的换行变为空格，而不是字面上的 `\n`。
- **PPTX：** 段落内的换行是换行符，而不是垂直制表符。
- **JSON、JSON Lines、通用 XML** 会包在围栏代码块中。TSV 会转为表格。
- **Notebook：** 代码围栏的语言取自 notebook 元数据，而不是总为 `python`。
- **图片：** 尺寸、EXIF、GPS 和 PNG 文本字段无需 exiftool 即可读取。

## 与其他工具的比较

### 与 markitdown 的速度和内存对比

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

*CLI* 指每个文件启动一个进程，包含启动和导入时间（这里 markitdown 约 13 秒中大部分是 Python 导入）。*进程内* 指工具已加载后单次转换的时间。峰值内存为进程的峰值工作集。数据是一台笔记本上 2–5 次运行的中位数，测量时还有其他程序在运行，倍数仅供粗略参考。 [`bench/bench.py`](bench/bench.py), [`bench/results/bench.json`](bench/results/bench.json)

### 其他工具

| 项目 | 简介 | 比 docmelt 更好的方面 |
| --- | --- | --- |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | docmelt 所遵循的 Python 原版（MIT） | 支持更多输入（Outlook `.msg`、旧版 `.xls`、音频转写、YouTube、用于 OCR 的 Azure Document Intelligence），LLM 图片说明，插件系统，Python API，以及庞大的社区 |
| [SylphxAI/anymd](https://github.com/SylphxAI/anymd) | Rust 编写的 CLI 和 MCP 服务器 | OCR、音频和视频，大纲/搜索 MCP 工具，提供 npm、PyPI、Homebrew 和 Docker 包。它的目标是超越 markitdown 的输出，而不是与之一致 |
| [muthuishere/anymd](https://github.com/muthuishere/anymd) | 纯 Go 库和二进制文件 | Go 库 API 和 15 MB 的静态二进制文件 |
| [docling](https://github.com/docling-project/docling)、[MinerU](https://github.com/opendatalab/MinerU) | Python 文档 AI | 用于扫描件、复杂 PDF 和表格的版面模型与 OCR；体量大得多 |
| [pandoc](https://pandoc.org/) | 通用文档转换器 | 既能读也能写，支持几十种格式，DOCX 读取器成熟；不支持 PDF 输入 |

如果你想在流水线或 agent 中获得 markitdown 的输出，又不想要 Python 环境，可以选择 docmelt。

## 常见问题

**它会把我的文档发送到别处吗？** 不会。转换在本地运行。唯一的网络访问是获取你传入的 URL，或 MCP 客户端请求的 URL。没有遥测。见 [SECURITY.md](SECURITY.md)。

**把 MCP 服务器交给 agent 安全吗？** 它可以读取进程有权读取的任何文件，并获取任何 URL。使用 `docmelt mcp --root <project folder> --no-fetch` 加以限制。转换后的文本可能包含提示注入；docmelt 不会过滤它们。

**扫描版 PDF？** docmelt 只读取文本层。扫描页不会产生文本，只会给出警告，因为 v0.1 中没有 OCR。

**为什么可执行文件这么大？** 它包含 Bun JavaScript 运行时：Windows 上约 96 MB，Linux 上 92 MB，macOS 上 64 MB，压缩后为 24–38 MB。作为对比，在基准测试机器上，装有 `markitdown[all]` 的 Python venv 为 281 MB。Node.js 包为 3 MB。

**哪些不受支持？** 旧版二进制 Office 文件（`.doc`、`.xls`、`.ppt`）、Outlook `.msg`、音频、视频、OCR 以及受密码保护的 PDF。

**PowerShell 重定向导致文本乱码。** Windows PowerShell 5.1 会对用 `>` 重定向的输出重新编码。请改用 `-o file.md`。

## 参与贡献

欢迎提交 issue 和 pull request。[CONTRIBUTING.md](CONTRIBUTING.md) 介绍了语料库、一致性参考结果和测试（`bun test`、`bun run parity`）。

## 许可证

MIT，见 [LICENSE](LICENSE)。打包的第三方代码和移植的代码保留各自的许可证；见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 致谢

灵感来自 [microsoft/markitdown](https://github.com/microsoft/markitdown)（MIT），docmelt 移植了它的转换器。HTML 转换器移植自 [python-markdownify](https://github.com/matthewwithanm/python-markdownify)（MIT），Word 公式转换器经由 markitdown 来自 [dwml](https://github.com/xiilei/dwml)（Apache-2.0）。解析由 [mammoth.js](https://github.com/mwilliamson/mammoth.js)、[pdf.js](https://github.com/mozilla/pdf.js)、[unpdf](https://github.com/unjs/unpdf)、[htmlparser2](https://github.com/fb55/htmlparser2) 和 [fflate](https://github.com/101arrowz/fflate) 完成。可执行文件使用 [Bun](https://bun.sh) 构建。
