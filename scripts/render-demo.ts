// Render docs/demo.svg from a real run: each command below is executed with
// the docmelt CLI from this checkout and its actual output is drawn as a
// terminal window. Regenerate with `bun scripts/render-demo.ts`.

import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");

interface Step {
  /** What the README reader sees after the prompt. */
  shown: string;
  /** Arguments actually passed to docmelt. */
  args: string[];
  /** Lines of output to keep (1-based, inclusive). */
  lines: [number, number];
}

const steps: Step[] = [
  { shown: "docmelt invoice.pdf", args: ["corpus/files/pdf/invoice.pdf"], lines: [1, 11] },
  { shown: "docmelt deck.pptx | head -n 12", args: ["corpus/files/pptx/deck.pptx"], lines: [1, 12] },
];

function run(args: string[]): string {
  const p = Bun.spawnSync([process.execPath, join(ROOT, "src", "cli.ts"), ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout.toString();
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Line = { text: string; kind: "prompt" | "out" | "gap" };
const lines: Line[] = [];
for (const s of steps) {
  lines.push({ text: s.shown, kind: "prompt" });
  const out = run(s.args).split("\n").slice(s.lines[0] - 1, s.lines[1]);
  for (const l of out) lines.push({ text: l, kind: "out" });
  lines.push({ text: "", kind: "gap" });
}
lines.pop();

const charW = 7.8;
const lineH = 19;
const padX = 18;
const top = 44;
const width = Math.ceil(Math.max(...lines.map((l) => (l.kind === "prompt" ? l.text.length + 2 : l.text.length))) * charW + padX * 2);
const height = top + lines.length * lineH + 18;

let y = top;
const body = lines
  .map((l) => {
    const row = y;
    y += lineH;
    if (l.kind === "gap") return "";
    if (l.kind === "prompt") {
      return `<text x="${padX}" y="${row}"><tspan class="p">$ </tspan><tspan class="c">${esc(l.text)}</tspan></text>`;
    }
    const cls = /^(#|<!--)/.test(l.text) ? "h" : /^\|/.test(l.text) ? "t" : "o";
    return `<text x="${padX}" y="${row}" class="${cls}" xml:space="preserve">${esc(l.text)}</text>`;
  })
  .join("\n  ");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="docmelt converting a PDF invoice and a PowerPoint deck to Markdown">
  <style>
    text { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 13px; }
    .p { fill: #7ee787; } .c { fill: #f0f6fc; font-weight: 600; } .o { fill: #c9d1d9; } .h { fill: #79c0ff; } .t { fill: #d2a8ff; }
  </style>
  <rect width="${width}" height="${height}" rx="10" fill="#0d1117"/>
  <circle cx="20" cy="18" r="6" fill="#ff5f57"/><circle cx="40" cy="18" r="6" fill="#febc2e"/><circle cx="60" cy="18" r="6" fill="#28c840"/>
  ${body}
</svg>
`;

mkdirSync(join(ROOT, "docs"), { recursive: true });
writeFileSync(join(ROOT, "docs", "demo.svg"), svg);
console.log(`docs/demo.svg ${width}x${height}, ${lines.length} lines`);
