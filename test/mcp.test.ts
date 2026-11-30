import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { join, resolve } from "node:path";
import { handle, runMcpServer, TOOL } from "../src/mcp";

const CORPUS = resolve(import.meta.dir, "..", "corpus", "files");

describe("mcp handlers", () => {
  test("initialize echoes a supported protocol version", async () => {
    const r = (await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, {}))!;
    expect((r.result as { protocolVersion: string }).protocolVersion).toBe("2025-06-18");
    const old = (await handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, {}))!;
    expect((old.result as { protocolVersion: string }).protocolVersion).toBe("2025-11-25");
  });

  test("tools/list exposes convert_to_markdown with path_or_url", async () => {
    const r = (await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }, {}))!;
    const tools = (r.result as { tools: (typeof TOOL)[] }).tools;
    expect(tools.map((t) => t.name)).toEqual(["convert_to_markdown"]);
    expect(tools[0]!.inputSchema.required).toEqual(["path_or_url"]);
  });

  test("tools/call converts a file", async () => {
    const r = (await handle(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "convert_to_markdown", arguments: { path_or_url: join(CORPUS, "csv", "people.csv") } } },
      {},
    ))!;
    const res = r.result as { content: { text: string }[]; isError: boolean };
    expect(res.isError).toBe(false);
    expect(res.content[0]!.text.split("\n")[0]).toBe("| id | name | city | score | comment |");
  });

  test("errors are tool results, unknown tools are protocol errors", async () => {
    const missing = (await handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "convert_to_markdown", arguments: { path_or_url: "nope.pdf" } } }, {}))!;
    expect((missing.result as { isError: boolean }).isError).toBe(true);
    const unknown = (await handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "other", arguments: {} } }, {}))!;
    expect(unknown.error?.code).toBe(-32602);
    const method = (await handle({ jsonrpc: "2.0", id: 6, method: "nope" }, {}))!;
    expect(method.error?.code).toBe(-32601);
  });

  test("--root blocks files outside the folder", async () => {
    const opts = { root: join(CORPUS, "csv") };
    const inside = (await handle({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "convert_to_markdown", arguments: { path_or_url: "people.csv" } } }, opts))!;
    expect((inside.result as { isError: boolean }).isError).toBe(false);
    const outside = (await handle({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "convert_to_markdown", arguments: { path_or_url: "../docx/letter.docx" } } }, opts))!;
    const res = outside.result as { isError: boolean; content: { text: string }[] };
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toContain("outside");
  });

  test("--no-fetch refuses URLs", async () => {
    const r = (await handle({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "convert_to_markdown", arguments: { path_or_url: "https://example.com/" } } }, { allowFetch: false }))!;
    expect((r.result as { isError: boolean }).isError).toBe(true);
  });

  test("notifications get no reply", async () => {
    expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }, {})).toBeNull();
  });
});

describe("mcp stdio loop", () => {
  test("newline-delimited JSON in, one reply per request out", async () => {
    const input = new PassThrough();
    const lines: string[] = [];
    const done = runMcpServer({ input, output: { write: (s: string) => lines.push(s) } });
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.write("not json\n");
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    input.end('{"jsonrpc":"2.0","id":2,"method":"tools/list"}');
    await done;
    const msgs = lines.map((l) => JSON.parse(l));
    expect(msgs.find((m) => m.id === 1)?.result).toEqual({});
    expect(msgs.find((m) => m.id === null)?.error.code).toBe(-32700);
    expect(msgs.find((m) => m.id === 2)?.result.tools.length).toBe(1);
    expect(lines.every((l) => l.endsWith("\n") && !l.slice(0, -1).includes("\n"))).toBe(true);
  });
});
