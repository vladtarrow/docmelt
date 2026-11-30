// Office Math (OMML) -> LaTeX for DOCX equations.
//
// Ported to TypeScript from microsoft/markitdown's converter_utils/docx/math
// (MIT License, Copyright (c) Microsoft Corporation), which is itself adapted
// from xiilei/dwml (https://github.com/xiilei/dwml, Apache License 2.0).
// Changes from the original: TypeScript port; missing property elements and
// integrals without an explicit operator no longer abort the conversion;
// unsupported limits fall back to \underset instead of raising.

import { parseDocument } from "htmlparser2";
import type { AnyNode, Element } from "domhandler";

const OMML_URI = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const WML_URI = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

const CHARS = new Set(["{", "}", "_", "^", "#", "&", "$", "%", "~"]);
const BRK = "\\\\";
const ALN = "&";
const FUNC_PLACE = "{fe}";

const CHR: Record<string, string> = {
  "\u0300": "\\grave", "\u0301": "\\acute", "\u0302": "\\hat", "\u0303": "\\tilde", "\u0304": "\\bar",
  "\u0305": "\\overbar", "\u0306": "\\breve", "\u0307": "\\dot", "\u0308": "\\ddot", "\u0309": "\\ovhook",
  "\u030a": "\\ocirc", "\u030c": "\\check", "\u0310": "\\candra", "\u0312": "\\oturnedcomma",
  "\u0315": "\\ocommatopright", "\u031a": "\\droang", "\u0338": "\\not", "\u20d0": "\\leftharpoonaccent",
  "\u20d1": "\\rightharpoonaccent", "\u20d2": "\\vertoverlay", "\u20d6": "\\overleftarrow", "\u20d7": "\\vec",
  "\u20db": "\\dddot", "\u20dc": "\\ddddot", "\u20e1": "\\overleftrightarrow", "\u20e7": "\\annuity",
  "\u20e9": "\\widebridgeabove", "\u20f0": "\\asteraccent", "\u0330": "\\wideutilde", "\u0331": "\\underbar",
  "\u20e8": "\\threeunderdot", "\u20ec": "\\underrightharpoondown", "\u20ed": "\\underleftharpoondown",
  "\u20ee": "\\underleftarrow", "\u20ef": "\\underrightarrow", "\u23b4": "\\overbracket", "\u23dc": "\\overparen",
  "\u23de": "\\overbrace", "\u23b5": "\\underbracket", "\u23dd": "\\underparen", "\u23df": "\\underbrace",
};

const CHR_BO: Record<string, string> = {
  "\u2140": "\\Bbbsum", "\u220f": "\\prod", "\u2210": "\\coprod", "\u2211": "\\sum", "\u222b": "\\int",
  "\u22c0": "\\bigwedge", "\u22c1": "\\bigvee", "\u22c2": "\\bigcap", "\u22c3": "\\bigcup",
  "\u2a00": "\\bigodot", "\u2a01": "\\bigoplus", "\u2a02": "\\bigotimes",
};

const T: Record<string, string> = (() => {
  const t: Record<string, string> = {};
  const greek = [
    "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu",
    "xi", "omicron", "pi", "rho", "varsigma", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega", "partial",
    "varepsilon", "vartheta", "varkappa", "varphi", "varrho", "varpi",
  ];
  greek.forEach((g, i) => (t[String.fromCodePoint(0x1d6fc + i)] = `\\${g} `));
  const sym: [number, string][] = [
    [0x2190, "leftarrow"], [0x2191, "uparrow"], [0x2192, "rightarrow"], [0x2193, "downarrow"],
    [0x2194, "leftrightarrow"], [0x2195, "updownarrow"], [0x2196, "nwarrow"], [0x2197, "nearrow"],
    [0x2198, "searrow"], [0x2199, "swarrow"], [0x22ee, "vdots"], [0x22ef, "cdots"], [0x22f0, "adots"],
    [0x22f1, "ddots"], [0x2260, "ne"], [0x2264, "leq"], [0x2265, "geq"], [0x2266, "leqq"], [0x2267, "geqq"],
    [0x2268, "lneqq"], [0x2269, "gneqq"], [0x226a, "ll"], [0x226b, "gg"], [0x2208, "in"], [0x2209, "notin"],
    [0x220b, "ni"], [0x220c, "nni"], [0x221e, "infty"], [0x00b1, "pm"], [0x2213, "mp"],
  ];
  for (const [cp, name] of sym) t[String.fromCodePoint(cp)] = `\\${name} `;
  for (let i = 0; i < 26; i++) t[String.fromCodePoint(0x1d434 + i)] = String.fromCharCode(65 + i);
  for (let i = 0; i < 26; i++) {
    const cp = i === 7 ? 0x210e : 0x1d44e + i; // U+1D455 is unassigned; italic h is U+210E
    t[String.fromCodePoint(cp)] = String.fromCharCode(97 + i);
  }
  return t;
})();

const FUNC: Record<string, string> = {
  sin: "\\sin({fe})", cos: "\\cos({fe})", tan: "\\tan({fe})", arcsin: "\\arcsin({fe})", arccos: "\\arccos({fe})",
  arctan: "\\arctan({fe})", arccot: "\\operatorname{arccot}({fe})", sinh: "\\sinh({fe})", cosh: "\\cosh({fe})",
  tanh: "\\tanh({fe})", coth: "\\coth({fe})", sec: "\\sec({fe})", csc: "\\csc({fe})", log: "\\log({fe})",
  ln: "\\ln({fe})", exp: "\\exp({fe})", det: "\\det({fe})", gcd: "\\gcd({fe})", lcm: "\\operatorname{lcm}({fe})",
  lim: "\\lim({fe})", max: "\\max({fe})", min: "\\min({fe})", sup: "\\sup({fe})", inf: "\\inf({fe})",
  dim: "\\dim({fe})", ker: "\\ker({fe})", hom: "\\hom({fe})", deg: "\\deg({fe})", arg: "\\arg({fe})",
};

const POS: Record<string, string> = { top: "\\overline", bot: "\\underline" };
const LIM_FUNC: Record<string, string> = { lim: "\\lim", max: "\\max", min: "\\min" };
const DIRECT = new Set(["box", "sSub", "sSup", "sSubSup", "num", "den", "deg", "e"]);

function escapeLatex(input: string): string {
  const s = input.replace(/\\\\/g, "\\");
  let last: string | null = null;
  let out = "";
  for (const c of s) {
    out += CHARS.has(c) && last !== "\\" ? "\\" + c : c;
    last = c;
  }
  return out;
}

class Pr {
  text = "";
  props: Record<string, string | undefined> = {};
}

type Value = string | Pr;
const str = (v: Value | undefined): string => (v === undefined ? "" : typeof v === "string" ? v : v.text);

class OmmlToLatex {
  constructor(private readonly prefix: string) {}

  private local(el: Element): string | null {
    const i = el.name.indexOf(":");
    const p = i < 0 ? "" : el.name.slice(0, i);
    return p === this.prefix ? el.name.slice(i + 1) : null;
  }

  private kids(el: Element): Element[] {
    return (el.children as AnyNode[]).filter((n): n is Element => n.type === "tag");
  }

  private val(el: Element): string | undefined {
    return el.attribs[`${this.prefix}:val`] ?? el.attribs["val"];
  }

  private list(el: Element, include?: Set<string>): [string, Value, Element][] {
    const out: [string, Value, Element][] = [];
    for (const k of this.kids(el)) {
      const tag = this.local(k);
      if (tag === null) continue;
      if (include && !include.has(tag)) continue;
      let t: Value | null = this.method(tag, k);
      if (t === null) {
        if (DIRECT.has(tag)) t = this.children(k);
        else if (tag.endsWith("Pr")) t = this.pr(k);
        else continue;
      }
      out.push([tag, t, k]);
    }
    return out;
  }

  private dict(el: Element, include?: Set<string>): Map<string, Value> {
    const m = new Map<string, Value>();
    for (const [tag, t] of this.list(el, include)) m.set(tag, t);
    return m;
  }

  children(el: Element, include?: Set<string>): string {
    return this.list(el, include)
      .map(([, t]) => str(t))
      .join("");
  }

  private pr(el: Element): Pr {
    const p = new Pr();
    for (const k of this.kids(el)) {
      const tag = this.local(k);
      if (tag === "brk") {
        p.props.brk = BRK;
        p.text += BRK;
      } else if (tag && ["chr", "pos", "begChr", "endChr", "type"].includes(tag)) {
        p.props[tag] = this.val(k);
      }
    }
    return p;
  }

  private prOf(m: Map<string, Value>, key: string): Pr {
    const v = m.get(key);
    return v instanceof Pr ? v : new Pr();
  }

  private method(tag: string, el: Element): Value | null {
    switch (tag) {
      case "acc": {
        const c = this.dict(el);
        const chr = this.prOf(c, "accPr").props.chr;
        const cmd = chr !== undefined ? CHR[chr] ?? "\\hat" : "\\hat";
        return `${cmd}{${str(c.get("e"))}}`;
      }
      case "bar": {
        const c = this.dict(el);
        const pr = this.prOf(c, "barPr");
        const cmd = pr.props.pos !== undefined ? POS[pr.props.pos] ?? "\\overline" : "\\overline";
        return pr.text + `${cmd}{${str(c.get("e"))}}`;
      }
      case "d": {
        const c = this.dict(el);
        const pr = this.prOf(c, "dPr");
        const beg = pr.props.begChr === undefined ? "(" : T[pr.props.begChr] ?? pr.props.begChr;
        const end = pr.props.endChr === undefined ? ")" : T[pr.props.endChr] ?? pr.props.endChr;
        return pr.text + `\\left${beg ? escapeLatex(beg) : "."}${str(c.get("e"))}\\right${end ? escapeLatex(end) : "."}`;
      }
      case "sPre":
        return null;
      case "sub":
        return `_{${this.children(el)}}`;
      case "sup":
        return `^{${this.children(el)}}`;
      case "f": {
        const c = this.dict(el);
        const pr = this.prOf(c, "fPr");
        const num = c.has("num") ? str(c.get("num")) : "None";
        const den = c.has("den") ? str(c.get("den")) : "None";
        const type = pr.props.type;
        let body: string;
        if (type === "skw") body = `^{${num}}/_{${den}}`;
        else if (type === "noBar") body = `\\genfrac{}{}{0pt}{}{${num}}{${den}}`;
        else if (type === "lin") body = `{${num}}/{${den}}`;
        else body = `\\frac{${num}}{${den}}`;
        return pr.text + body;
      }
      case "func": {
        const c = this.dict(el);
        const name = c.has("fName") ? str(c.get("fName")) : FUNC_PLACE;
        return name.split(FUNC_PLACE).join(str(c.get("e")));
      }
      case "fName": {
        const parts: string[] = [];
        let name: string[] = [];
        const flush = () => {
          if (!name.length) return;
          const n = name.join("");
          name = [];
          parts.push(FUNC[n] ?? `\\operatorname{${n}}({fe})`);
        };
        for (const [tag, t] of this.list(el)) {
          if (tag === "r") name.push(str(t));
          else {
            flush();
            parts.push(str(t));
          }
        }
        flush();
        const t = parts.join("");
        return t.includes(FUNC_PLACE) ? t : t + FUNC_PLACE;
      }
      case "groupChr": {
        const c = this.dict(el);
        const pr = this.prOf(c, "groupChrPr");
        const cmd = pr.props.chr !== undefined ? CHR[pr.props.chr] ?? "\\underbrace" : "\\underbrace";
        return pr.text + `${cmd}{${str(c.get("e"))}}`;
      }
      case "rad": {
        const c = this.dict(el);
        const text = c.has("e") ? str(c.get("e")) : "None";
        const deg = str(c.get("deg"));
        return deg ? `\\sqrt[${deg}]{${text}}` : `\\sqrt{${text}}`;
      }
      case "eqArr":
        return `\\begin{array}{c}${this.list(el, new Set(["e"])).map(([, t]) => str(t)).join(BRK)}\\end{array}`;
      case "limLow": {
        const c = this.dict(el, new Set(["e", "lim"]));
        const e = str(c.get("e"));
        const lim = c.has("lim") ? str(c.get("lim")) : "None";
        const f = LIM_FUNC[e];
        return f ? `${f}_{${lim}}` : `\\underset{${lim}}{${e}}`;
      }
      case "limUpp": {
        const c = this.dict(el, new Set(["e", "lim"]));
        return `\\overset{${c.has("lim") ? str(c.get("lim")) : "None"}}{${c.has("e") ? str(c.get("e")) : "None"}}`;
      }
      case "lim":
        return this.children(el).split("\\rightarrow").join("\\to");
      case "m": {
        const rows = this.list(el)
          .filter(([tag]) => tag === "mr")
          .map(([, t]) => str(t));
        return `\\begin{matrix}${rows.join(BRK)}\\end{matrix}`;
      }
      case "mr":
        return this.list(el, new Set(["e"]))
          .map(([, t]) => str(t))
          .join(ALN);
      case "nary": {
        const res: string[] = [];
        let bo = "\\int";
        for (const [tag, t] of this.list(el)) {
          if (tag === "naryPr") {
            const chr = t instanceof Pr ? t.props.chr : undefined;
            bo = chr === undefined ? "\\int" : CHR_BO[chr] ?? chr;
          } else res.push(str(t));
        }
        return bo + res.join("");
      }
      case "r": {
        const tEl = this.kids(el).find((k) => this.local(k) === "t");
        const raw = tEl ? textOf(tEl) : "";
        let s = "";
        for (const ch of raw) s += T[ch] ?? ch;
        return escapeLatex(s);
      }
      default:
        return null;
    }
  }
}

function textOf(n: AnyNode): string {
  if (n.type === "text") return n.data;
  if ("children" in n) return (n.children as AnyNode[]).map(textOf).join("");
  return "";
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function prefixFor(xml: string, uri: string, fallback: string): string {
  const re = new RegExp(`xmlns:([A-Za-z0-9_.-]+)\\s*=\\s*["']${uri.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}["']`);
  return re.exec(xml)?.[1] ?? fallback;
}

/**
 * Replace every m:oMathPara / m:oMath in a WordprocessingML part with a text
 * run holding $$LaTeX$$ (display) or $LaTeX$ (inline). Returns null when the
 * part has no math.
 */
export function ommlToLatex(xml: string): string | null {
  const m = prefixFor(xml, OMML_URI, "m");
  const w = prefixFor(xml, WML_URI, "w");
  if (!xml.includes(`<${m}:oMath`)) return null;
  const doc = parseDocument(xml, { xmlMode: true, decodeEntities: true, withStartIndices: true, withEndIndices: true });
  const conv = new OmmlToLatex(m);
  const spans: [number, number, string][] = [];
  const latexOf = (el: Element): string => {
    try {
      return conv.children(el);
    } catch {
      return escapeLatex(textOf(el));
    }
  };
  const run = (text: string) => `<${w}:r><${w}:t xml:space="preserve">${xmlEscape(text)}</${w}:t></${w}:r>`;
  const visit = (n: AnyNode) => {
    if (n.type !== "tag") {
      if ("children" in n) (n.children as AnyNode[]).forEach(visit);
      return;
    }
    const el = n as Element;
    if (el.name === `${m}:oMathPara`) {
      const maths: Element[] = [];
      const collect = (x: AnyNode) => {
        if (x.type === "tag" && (x as Element).name === `${m}:oMath`) maths.push(x as Element);
        else if ("children" in x) (x.children as AnyNode[]).forEach(collect);
      };
      (el.children as AnyNode[]).forEach(collect);
      const runs = maths.map((x) => run(`$$${latexOf(x)}$$`)).join("");
      spans.push([el.startIndex!, el.endIndex! + 1, `<${w}:p>${runs}</${w}:p>`]);
      return;
    }
    if (el.name === `${m}:oMath`) {
      spans.push([el.startIndex!, el.endIndex! + 1, run(`$${latexOf(el)}$`)]);
      return;
    }
    (el.children as AnyNode[]).forEach(visit);
  };
  visit(doc);
  if (!spans.length) return null;
  let out = "";
  let last = 0;
  for (const [a, b, rep] of spans) {
    out += xml.slice(last, a) + rep;
    last = b;
  }
  return out + xml.slice(last);
}
