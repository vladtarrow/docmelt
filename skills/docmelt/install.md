# Installing docmelt

docmelt is a single executable with no runtime to install.

## Download a release binary

From https://github.com/vladtarrow/docmelt/releases/latest download the file for the platform:

| Platform | File |
| --- | --- |
| Windows x64 | `docmelt-windows-x64.exe` (rename to `docmelt.exe`) |
| Linux x64 | `docmelt-linux-x64` |
| macOS Apple silicon | `docmelt-darwin-arm64` |

Put it in a folder on the PATH. On Linux and macOS run `chmod +x docmelt`.
On macOS, if the system refuses to open a downloaded binary, run
`xattr -d com.apple.quarantine ./docmelt` once.

## Or run it with Node.js 20+

```
npx -y github:vladtarrow/docmelt report.docx
```

## MCP server

`docmelt mcp` serves the `convert_to_markdown` tool over stdio. Configuration
snippets for Claude Code, Codex CLI, Gemini CLI, Cursor, VS Code and other
agents are in the project README.
