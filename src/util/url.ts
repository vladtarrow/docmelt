// Python urllib.parse behaviour that markitdown relies on when it rewrites
// link targets: urlparse / urlunparse and quote() with safe="/".

export interface ParsedUrl {
  scheme: string;
  netloc: string;
  path: string;
  params: string;
  query: string;
  fragment: string;
}

const SCHEME_CHARS = /^[A-Za-z][A-Za-z0-9+\-.]*$/;
const USES_PARAMS = new Set(["", "ftp", "hdl", "prospero", "http", "imap", "https", "shttp", "rtsp", "rtsps", "rtspu", "sip", "sips", "mms", "sftp", "tel"]);
const USES_NETLOC = new Set(["", "ftp", "http", "gopher", "nntp", "telnet", "imap", "wais", "file", "mms", "https", "shttp", "snews", "prospero", "rtsp", "rtsps", "rtspu", "rsync", "svn", "svn+ssh", "sftp", "nfs", "git", "git+ssh", "ws", "wss", "itms-services"]);

export function urlparse(url: string): ParsedUrl {
  // Python strips leading C0 control/space characters and removes tab/newline.
  url = url.replace(/^[\x00-\x20]+/, "").replace(/[\t\r\n]/g, "");
  let scheme = "";
  let rest = url;
  const colon = url.indexOf(":");
  if (colon > 0) {
    const cand = url.slice(0, colon);
    if (SCHEME_CHARS.test(cand)) {
      scheme = cand.toLowerCase();
      rest = url.slice(colon + 1);
    }
  }
  let netloc = "";
  if (rest.startsWith("//")) {
    let end = rest.length;
    for (const ch of ["/", "?", "#"]) {
      const i = rest.indexOf(ch, 2);
      if (i >= 0 && i < end) end = i;
    }
    netloc = rest.slice(2, end);
    rest = rest.slice(end);
  }
  let fragment = "";
  const hash = rest.indexOf("#");
  if (hash >= 0) {
    fragment = rest.slice(hash + 1);
    rest = rest.slice(0, hash);
  }
  let query = "";
  const q = rest.indexOf("?");
  if (q >= 0) {
    query = rest.slice(q + 1);
    rest = rest.slice(0, q);
  }
  let params = "";
  let path = rest;
  if (USES_PARAMS.has(scheme) && path.includes(";")) {
    const slash = path.lastIndexOf("/");
    const semi = path.indexOf(";", slash < 0 ? 0 : slash);
    if (semi >= 0) {
      params = path.slice(semi + 1);
      path = path.slice(0, semi);
    }
  }
  return { scheme, netloc, path, params, query, fragment };
}

export function urlunparse(u: ParsedUrl): string {
  let url = u.params ? `${u.path};${u.params}` : u.path;
  if (u.netloc || (u.scheme && USES_NETLOC.has(u.scheme) && url.slice(0, 2) !== "//")) {
    if (url && url[0] !== "/") url = "/" + url;
    url = "//" + (u.netloc || "") + url;
  }
  if (u.scheme) url = u.scheme + ":" + url;
  if (u.query) url += "?" + u.query;
  if (u.fragment) url += "#" + u.fragment;
  return url;
}

const ALWAYS_SAFE = /[A-Za-z0-9_.\-~]/;
const encoder = new TextEncoder();

/** urllib.parse.quote(s, safe="/") */
export function quote(s: string): string {
  let out = "";
  for (const ch of s) {
    if (ch === "/" || ALWAYS_SAFE.test(ch)) {
      out += ch;
      continue;
    }
    for (const b of encoder.encode(ch)) out += "%" + b.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}

/** Quote a path but keep existing %HH octets as they are (markitdown 0.1.9). */
export function quotePathPreservingPercent(path: string): string {
  const re = /%[0-9A-Fa-f]{2}/g;
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(path))) {
    out += quote(path.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + quote(path.slice(last));
}

/** Resolve a possibly relative reference against a base URL; returns ref on failure. */
export function resolveUrl(base: string, ref: string): string {
  if (!base) return ref;
  try {
    return new URL(ref, base).href;
  } catch {
    return ref;
  }
}
