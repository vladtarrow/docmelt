# Security

## What docmelt touches

- **Files:** it reads the files and folders you pass to it. With `-o` it
  writes Markdown files, and in folder mode it creates the output folder tree
  and overwrites earlier `.md` output with the same name. It never deletes
  files and never executes anything found in a document (no macros, scripts,
  or embedded programs).
- **Network:** only when you pass an `http(s)://` URL, or when an MCP client
  asks the `convert_to_markdown` tool for one. Downloads follow redirects,
  time out after 60 seconds and stop at 256 MB (change with `--max-size`).
  There is no telemetry and no other network access. Links and images inside
  documents are never fetched.
- **Archives:** ZIP-based formats are inflated in memory with limits (256 MB
  inflated in total per conversion, shared by nested archives, 50,000 entries,
  archives nested at most 4
  levels deep) to stop zip bombs.
- **Parsing:** documents are parsed by pure JavaScript code (mammoth.js,
  pdf.js with `isEvalSupported: false`, htmlparser2, fflate). XML entities
  are not resolved against external resources.

## The MCP server

`docmelt mcp` lets an AI agent read any file the server process can read and
fetch any URL. When you do not fully trust the agent or the documents it
handles (prompt injection is a real risk), restrict it:

```
docmelt mcp --root /path/to/project   # only files inside this folder
docmelt mcp --no-fetch                 # no downloads
```

`--root` resolves symbolic links before checking the path. Without
`--no-fetch` the tool can request any URL the machine can reach, including
`localhost` and private network addresses; turn fetching off on machines that
can reach internal services.

Converted Markdown is untrusted text. A document can contain instructions
aimed at an AI agent; docmelt passes the text through and does not try to
detect them.

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting
(https://github.com/vladtarrow/docmelt/security/advisories/new) instead of a
public issue. You can expect a first reply within a week.
