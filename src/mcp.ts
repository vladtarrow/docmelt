// A minimal MCP server over stdio (newline-delimited JSON-RPC 2.0) with one
// tool, convert_to_markdown. No SDK dependency; nothing but protocol messages
// is ever written to stdout.

import { isAbsolute, resolve } from "node:path";
import { convertBytes } from "./convert";
import { VERSION, describeError, isUrl, loadInput } from "./io";

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export interface McpOptions {
  /** Only allow local files under this folder. */
  root?: string;
  /** Allow http(s) downloads (default true). */
  allowFetch?: boolean;
  /** Streams, for tests. */
  input?: NodeJS.ReadableStream;
  output?: { write(chunk: string): unknown };
}

export const TOOL = {
  name: "convert_to_markdown",
  title: "Convert a document to Markdown",
  description:
    "Convert a document to Markdown text. Use it instead of reading binary files such as .docx, .pptx, .xlsx, .pdf, .epub, .ipynb or .zip directly. " +
    "Accepts a local file path, a file: URI, an http(s) URL or a data: URI. Supported: Word, PowerPoint, Excel, PDF (text layer, no OCR), HTML and web pages, " +
    "CSV/TSV, JSON, XML/RSS/Atom, EPUB, Jupyter notebooks, ZIP archives (recursively) and image metadata.",
  inputSchema: {
    type: "object",
    properties: {
      path_or_url: {
        type: "string",
        description: "Path to a local file (absolute, or relative to the server's working folder), a file: URI, an http(s) URL, or a data: URI.",
      },
    },
    required: ["path_or_url"],
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
};

interface Request {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

type Reply = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

export async function callTool(name: string, args: Record<string, unknown>, opts: McpOptions) {
  if (name !== TOOL.name) throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
  const spec = (args.path_or_url ?? args.uri) as unknown;
  if (typeof spec !== "string" || !spec.trim()) {
    return { content: [{ type: "text", text: "Error: path_or_url must be a non-empty string" }], isError: true };
  }
  try {
    let target = spec.trim();
    if (!isUrl(target) && !/^(data|file):/i.test(target) && !isAbsolute(target)) {
      target = resolve(opts.root ?? process.cwd(), target);
    }
    const loaded = await loadInput(target, { allowFetch: opts.allowFetch !== false, root: opts.root });
    const r = await convertBytes(loaded.bytes, {
      source: isUrl(spec) ? spec : spec.split(/[\\/]/).pop(),
      url: loaded.url,
      mimeType: loaded.mimeType,
      charset: loaded.charset,
    });
    let text = r.markdown;
    if (r.warnings.length) text += `\n\n> docmelt: ${r.warnings.join("; ")}`;
    return { content: [{ type: "text", text }], isError: false };
  } catch (err) {
    return { content: [{ type: "text", text: `Error: ${spec}: ${describeError(err)}` }], isError: true };
  }
}

export async function handle(msg: Request, opts: McpOptions): Promise<Reply | null> {
  const id = msg.id ?? null;
  const isNotification = msg.id === undefined;
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return isNotification ? null : { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request" } };
  }
  try {
    switch (msg.method) {
      case "initialize": {
        const requested = String(msg.params?.protocolVersion ?? "");
        const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "docmelt", title: "docmelt", version: VERSION },
            instructions: "Call convert_to_markdown on binary documents (docx, pptx, xlsx, pdf, epub, ipynb, zip) instead of reading their bytes.",
          },
        };
      }
      case "ping":
        return isNotification ? null : { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: [TOOL] } };
      case "tools/call": {
        const name = String(msg.params?.name ?? "");
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        return { jsonrpc: "2.0", id, result: await callTool(name, args, opts) };
      }
      case "resources/list":
        return { jsonrpc: "2.0", id, result: { resources: [] } };
      case "prompts/list":
        return { jsonrpc: "2.0", id, result: { prompts: [] } };
      default:
        if (msg.method.startsWith("notifications/") || isNotification) return null;
        return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
    }
  } catch (err) {
    if (isNotification) return null;
    const code = (err as { code?: number }).code ?? -32603;
    return { jsonrpc: "2.0", id, error: { code, message: (err as Error).message } };
  }
}

export function runMcpServer(opts: McpOptions): Promise<void> {
  const input = (opts.input ?? process.stdin) as NodeJS.ReadableStream;
  const out = opts.output ?? process.stdout;
  const send = (obj: unknown) => out.write(JSON.stringify(obj) + "\n");
  const pending = new Set<Promise<void>>();
  let buf = "";
  const dispatch = (line: string) => {
    const text = line.trim();
    if (!text) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    const run = async () => {
      if (Array.isArray(parsed)) {
        const replies = (await Promise.all(parsed.map((m) => handle(m as Request, opts)))).filter(Boolean);
        if (replies.length) send(replies);
      } else {
        const reply = await handle(parsed as Request, opts);
        if (reply) send(reply);
      }
    };
    const p: Promise<void> = run().catch((err) => {
      process.stderr.write(`docmelt mcp: ${(err as Error).message}\n`);
    });
    pending.add(p);
    p.finally(() => pending.delete(p));
  };
  return new Promise((resolveDone) => {
    input.setEncoding?.("utf8");
    input.on("data", (chunk: string | Buffer) => {
      buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        dispatch(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    });
    input.on("end", async () => {
      if (buf.trim()) dispatch(buf);
      await Promise.all([...pending]);
      resolveDone();
    });
  });
}
