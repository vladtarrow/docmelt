// Check that every translated README keeps the English code blocks byte for
// byte, the same links, and a correct language switcher.
//   bun scripts/check-translations.ts

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const LANGS: [string, string][] = [
  ["README.md", "English"],
  ["README.zh-CN.md", "简体中文"],
  ["README.es.md", "Español"],
  ["README.de.md", "Deutsch"],
  ["README.fr.md", "Français"],
  ["README.it.md", "Italiano"],
  ["README.pt-BR.md", "Português"],
];

const blocks = (s: string) => [...s.matchAll(/^```[\s\S]*?^```/gm)].map((m) => m[0]);
const urls = (s: string) => [...s.slice(s.indexOf("\n") + 1).matchAll(/\]\(([^)\s]+)/g)].map((m) => m[1]!).filter((u) => !u.startsWith("#")).sort();
const switcher = (self: string) =>
  LANGS.map(([file, name]) => (file === self ? `**${name}**` : `[${name}](${file})`)).join(" | ");

const en = readFileSync(join(ROOT, "README.md"), "utf8");
let bad = 0;
for (const [file] of LANGS) {
  const p = join(ROOT, file);
  if (!existsSync(p)) {
    console.log(`${file}: missing`);
    bad++;
    continue;
  }
  const t = readFileSync(p, "utf8");
  const problems: string[] = [];
  if (t.split("\n")[0] !== switcher(file)) problems.push("language switcher");
  if (JSON.stringify(blocks(t)) !== JSON.stringify(blocks(en))) problems.push("code blocks differ");
  if (JSON.stringify(urls(t)) !== JSON.stringify(urls(en))) problems.push("links differ");
  for (const m of t.matchAll(/\]\(#([^)]+)\)/g)) {
    const anchors = [...t.matchAll(/^#+ (.+)$/gm)].map((h) => h[1]!.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s/g, "-"));
    if (!anchors.includes(m[1]!)) problems.push(`anchor #${m[1]} not found`);
  }
  console.log(`${file}: ${problems.length ? problems.join(", ") : "ok"}`);
  if (problems.length) bad++;
}
process.exit(bad ? 1 : 0);
