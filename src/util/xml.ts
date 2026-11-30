// XML helpers on top of htmlparser2's DOM (xmlMode). Element names keep their
// namespace prefix ("a:t", "w:p"); lookups match on the local name so files
// written with unusual prefixes still work.

import { parseDocument } from "htmlparser2";
import type { AnyNode, Document, Element } from "domhandler";
import { ZipArchive, dirOf, relsPathFor, resolvePartPath } from "./zip";

export type { Element, Document, AnyNode };

export function parseXml(text: string): Document {
  return parseDocument(text, { xmlMode: true, decodeEntities: true });
}

export function localName(name: string): string {
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(i + 1);
}

export function isElement(n: AnyNode | null | undefined): n is Element {
  return !!n && (n.type === "tag" || n.type === "script" || n.type === "style");
}

export function elements(parent: AnyNode | null | undefined): Element[] {
  if (!parent || !("children" in parent)) return [];
  return (parent.children as AnyNode[]).filter(isElement);
}

export function childrenNamed(parent: AnyNode | null | undefined, local: string): Element[] {
  return elements(parent).filter((e) => localName(e.name) === local);
}

export function child(parent: AnyNode | null | undefined, local: string): Element | undefined {
  return elements(parent).find((e) => localName(e.name) === local);
}

/** Follow a path of local names through first-child matches. */
export function path(parent: AnyNode | null | undefined, ...locals: string[]): Element | undefined {
  let cur: AnyNode | undefined = parent ?? undefined;
  for (const l of locals) {
    cur = child(cur, l);
    if (!cur) return undefined;
  }
  return cur as Element | undefined;
}

export function descendants(parent: AnyNode | null | undefined, local: string, out: Element[] = []): Element[] {
  for (const e of elements(parent)) {
    if (localName(e.name) === local) out.push(e);
    descendants(e, local, out);
  }
  return out;
}

export function firstDescendant(parent: AnyNode | null | undefined, local: string): Element | undefined {
  for (const e of elements(parent)) {
    if (localName(e.name) === local) return e;
    const d = firstDescendant(e, local);
    if (d) return d;
  }
  return undefined;
}

/** Attribute by exact name, then by local name. */
export function attr(el: Element | null | undefined, name: string): string | undefined {
  if (!el) return undefined;
  const a = el.attribs;
  if (name in a) return a[name];
  for (const k of Object.keys(a)) if (localName(k) === name) return a[k];
  return undefined;
}

/** Concatenated text of all descendant text and CDATA nodes. */
export function textContent(node: AnyNode | null | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.data;
  if (node.type === "cdata") return node.children.map(textContent).join("");
  if ("children" in node) return (node.children as AnyNode[]).map(textContent).join("");
  return "";
}

export function rootElement(doc: Document): Element | undefined {
  return elements(doc)[0];
}

export interface Relationship {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

/** Read the relationships of an OPC part: id -> resolved target path. */
export function readRels(zip: ZipArchive, partPath: string): Map<string, Relationship> {
  const out = new Map<string, Relationship>();
  const relsText = zip.tryReadText(relsPathFor(partPath));
  if (!relsText) return out;
  const doc = parseXml(relsText);
  const base = dirOf(partPath);
  for (const r of descendants(doc, "Relationship")) {
    const id = attr(r, "Id");
    const target = attr(r, "Target");
    if (!id || target === undefined) continue;
    const external = (attr(r, "TargetMode") ?? "").toLowerCase() === "external";
    out.set(id, {
      id,
      type: attr(r, "Type") ?? "",
      target: external ? target : resolvePartPath(base, decodeURIComponentSafe(target)),
      external,
    });
  }
  return out;
}

export function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
