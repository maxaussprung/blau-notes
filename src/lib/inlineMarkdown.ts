/**
 * Inline Markdown parser (pure, no app imports; tested by scripts/check-markdown.ts).
 *
 * CommonMark-ish: backslash escapes, code spans, nested emphasis (`*`/`_`, intraword `_` is not
 * emphasis), strong, GFM strike (`~~`), highlight (`==`, the common extension; same rules as `~~`),
 * links with balanced brackets in the text and balanced parentheses in the destination, `<https://…>`
 * autolinks and bare `https://…` / `www.…` URLs. Links never contain links. The renderer (markdown.tsx)
 * decides which hrefs may be opened. `parseInline(src, spans)` also reports where each formatted run's
 * markers sit in the source (the format toolbar / shortcuts use that – src/lib/inlineFormat.ts).
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'bold' | 'italic' | 'strike' | 'highlight'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[]; auto?: boolean };

export type FormatKind = 'bold' | 'italic' | 'strike' | 'highlight' | 'code';
/** A formatted run in the source: its opening and closing markers, each `[from, to)` (empty for bare URLs). */
export type Span = { kind: FormatKind | 'link'; open: [number, number]; close: [number, number] };

/** `pos`: source index of the run's first remaining character (openers lose characters at the end, closers at the start). */
type Delim = { t: 'delim'; ch: '*' | '_' | '~' | '='; n: number; orig: number; open: boolean; close: boolean; pos: number };
type Bracket = { t: 'bracket'; active: boolean; pos: number };
type Piece = Inline | Delim | Bracket;

const PUNCT = /[!-/:-@[-`{-~\p{P}\p{S}]/u;
const ESCAPABLE = /[!-/:-@[-`{-~]/;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isPunct = (c: string | undefined) => c !== undefined && PUNCT.test(c);

const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"[\]`]+/iy;
const ANGLE_RE = /<((?:https?|mailto|tel):[^\s<>]+)>/iy;

/** Trailing punctuation isn't part of a bare URL ("see https://x.org."); a ")" only if unbalanced. */
function trimUrl(url: string): string {
  let u = url;
  for (;;) {
    const last = u[u.length - 1];
    if (last && /[.,;:!?'"*_~]/.test(last)) u = u.slice(0, -1);
    else if (last === ')' && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1);
    else return u;
  }
}

/** `(dest "title")` right at `i` (the `(`): returns the href and the index after `)`, or null. */
function linkDest(s: string, i: number): { href: string; end: number } | null {
  if (s[i] !== '(') return null;
  let j = i + 1;
  while (s[j] === ' ' || s[j] === '\t' || s[j] === '\n') j++;
  let href = '';
  if (s[j] === '<') {
    j++;
    while (j < s.length && s[j] !== '>' && s[j] !== '\n') {
      if (s[j] === '\\' && ESCAPABLE.test(s[j + 1] ?? '')) j++;
      href += s[j++];
    }
    if (s[j] !== '>') return null;
    j++;
  } else {
    let depth = 0;
    while (j < s.length) {
      const c = s[j];
      if (c === '\\' && ESCAPABLE.test(s[j + 1] ?? '')) {
        href += s[j + 1];
        j += 2;
        continue;
      }
      if (/\s/.test(c) || c.charCodeAt(0) < 0x20) break;
      if (c === '(') depth++;
      else if (c === ')') {
        if (depth === 0) break;
        depth--;
      }
      href += c;
      j++;
    }
    if (depth !== 0) return null;
  }
  while (s[j] === ' ' || s[j] === '\t' || s[j] === '\n') j++;
  // Optional title: "…", '…' or (…) – parsed and dropped.
  const q = s[j];
  if (q === '"' || q === "'" || q === '(') {
    const close = q === '(' ? ')' : q;
    j++;
    while (j < s.length && s[j] !== close) j += s[j] === '\\' ? 2 : 1;
    if (s[j] !== close) return null;
    j++;
    while (s[j] === ' ' || s[j] === '\t' || s[j] === '\n') j++;
  }
  if (s[j] !== ')') return null;
  return { href, end: j + 1 };
}

const plain = (p: Piece): Inline =>
  p.t === 'delim' ? { t: 'text', v: p.ch.repeat(p.n) } : p.t === 'bracket' ? { t: 'text', v: '[' } : p;

/** Merge adjacent text nodes, drop empty ones. */
function tidy(nodes: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const n of nodes) {
    if (n.t === 'text') {
      if (!n.v) continue;
      const prev = out[out.length - 1];
      if (prev?.t === 'text') {
        out[out.length - 1] = { t: 'text', v: prev.v + n.v };
        continue;
      }
    }
    out.push(n);
  }
  return out;
}

/** CommonMark's "process emphasis" over a piece list (in place) → inline nodes. */
function emphasis(arr: Piece[], spans?: Span[]): Inline[] {
  for (let ci = 0; ci < arr.length; ci++) {
    const c = arr[ci];
    if (c.t !== 'delim' || !c.close || c.n === 0) continue;
    let oi = -1;
    for (let j = ci - 1; j >= 0; j--) {
      const o = arr[j];
      if (o.t !== 'delim' || o.ch !== c.ch || !o.open || o.n === 0) continue;
      if (c.ch === '~' || c.ch === '=') {
        if (o.n !== c.n) continue;
      } else if ((o.close || c.open) && (o.orig + c.orig) % 3 === 0 && !(o.orig % 3 === 0 && c.orig % 3 === 0)) continue;
      oi = j;
      break;
    }
    if (oi < 0) continue;
    const o = arr[oi] as Delim;
    const use = c.ch === '~' || c.ch === '=' ? c.n : o.n >= 2 && c.n >= 2 ? 2 : 1;
    const kind = c.ch === '~' ? 'strike' : c.ch === '=' ? 'highlight' : use === 2 ? 'bold' : 'italic';
    const node: Inline = { t: kind, c: tidy(arr.slice(oi + 1, ci).map(plain)) };
    spans?.push({ kind, open: [o.pos + o.n - use, o.pos + o.n], close: [c.pos, c.pos + use] });
    o.n -= use;
    c.n -= use;
    c.pos += use;
    arr.splice(oi + 1, ci - oi - 1, node);
    let cIdx = oi + 2;
    if (o.n === 0) {
      arr.splice(oi, 1);
      cIdx--;
    }
    if (c.n === 0) arr.splice(cIdx, 1);
    ci = cIdx - 1; // re-examine the closer (if left) or continue right after it
  }
  return tidy(arr.map(plain));
}

/** Links can't contain links: inner links (e.g. autolinked URLs in the text) become their text. */
function unlink(nodes: Inline[]): Inline[] {
  return tidy(
    nodes.flatMap((n): Inline[] =>
      n.t === 'link' ? unlink(n.c) : n.t === 'bold' || n.t === 'italic' || n.t === 'strike' || n.t === 'highlight' ? [{ ...n, c: unlink(n.c) }] : [n],
    ),
  );
}

/** `spans`: filled with where each formatted run and link sits in `src` (see Span). */
export function parseInline(src: string, spans?: Span[]): Inline[] {
  const s = src;
  const arr: Piece[] = [];
  const brackets: Bracket[] = [];
  let buf = '';
  const flush = () => {
    if (buf) arr.push({ t: 'text', v: buf });
    buf = '';
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\') {
      const nx = s[i + 1];
      if (nx !== undefined && ESCAPABLE.test(nx)) {
        buf += nx;
        i += 2;
      } else {
        buf += ch;
        i++;
      }
      continue;
    }
    if (ch === '`') {
      let n = 1;
      while (s[i + n] === '`') n++;
      const fence = '`'.repeat(n);
      let k = i + n;
      let end = -1;
      while ((k = s.indexOf(fence, k)) >= 0) {
        let m = fence.length;
        while (s[k + m] === '`') m++;
        if (m === n) {
          end = k;
          break;
        }
        k += m;
      }
      if (end < 0) {
        buf += fence;
        i += n;
        continue;
      }
      let code = s.slice(i + n, end).replace(/\n/g, ' ');
      if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
      flush();
      arr.push({ t: 'code', v: code });
      spans?.push({ kind: 'code', open: [i, i + n], close: [end, end + n] });
      i = end + n;
      continue;
    }
    if (ch === '*' || ch === '_' || ch === '~' || ch === '=') {
      let n = 1;
      while (s[i + n] === ch) n++;
      if ((ch === '~' || ch === '=') && n !== 2) {
        buf += s.slice(i, i + n);
        i += n;
        continue;
      }
      const before = i > 0 ? s[i - 1] : undefined;
      const after = s[i + n];
      const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
      const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
      let open = left;
      let close = right;
      if (ch === '_') {
        open = left && (!right || isPunct(before));
        close = right && (!left || isPunct(after));
      }
      flush();
      if (open || close) arr.push({ t: 'delim', ch, n, orig: n, open, close, pos: i });
      else arr.push({ t: 'text', v: s.slice(i, i + n) });
      i += n;
      continue;
    }
    if (ch === '[') {
      flush();
      const b: Bracket = { t: 'bracket', active: true, pos: i };
      arr.push(b);
      brackets.push(b);
      i++;
      continue;
    }
    if (ch === ']') {
      const b = brackets.pop();
      const dest = b?.active ? linkDest(s, i + 1) : null;
      if (!b || !dest) {
        buf += ']';
        i++;
        continue;
      }
      flush();
      const at = arr.indexOf(b);
      const inner = arr.splice(at);
      inner.shift();
      arr.push({ t: 'link', href: dest.href.trim(), c: unlink(emphasis(inner, spans)) });
      spans?.push({ kind: 'link', open: [b.pos, b.pos + 1], close: [i, dest.end] });
      for (const ob of brackets) ob.active = false; // no links inside links
      i = dest.end;
      continue;
    }
    if (ch === '<') {
      ANGLE_RE.lastIndex = i;
      const m = ANGLE_RE.exec(s);
      if (m) {
        flush();
        arr.push({ t: 'link', href: m[1], c: [{ t: 'text', v: m[1] }], auto: true });
        spans?.push({ kind: 'link', open: [i, i + 1], close: [i + m[0].length - 1, i + m[0].length] });
        i += m[0].length;
        continue;
      }
    }
    if ((ch === 'h' || ch === 'H' || ch === 'w' || ch === 'W') && !(i > 0 && /[\w@/.]/.test(s[i - 1]))) {
      URL_RE.lastIndex = i;
      const m = URL_RE.exec(s);
      if (m) {
        const url = trimUrl(m[0]);
        const www = /^www\./i.test(url);
        if (url.length >= (www ? 5 : 9)) {
          flush();
          arr.push({ t: 'link', href: www ? 'https://' + url : url, c: [{ t: 'text', v: url }], auto: true });
          spans?.push({ kind: 'link', open: [i, i], close: [i + url.length, i + url.length] });
          i += url.length;
          continue;
        }
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return emphasis(arr, spans);
}

/** Where the formatted runs and links of `src` sit (see Span). */
export function formatSpans(src: string): Span[] {
  const spans: Span[] = [];
  parseInline(src, spans);
  return spans;
}

/** Visible text of inline nodes. */
export function inlineText(nodes: Inline[]): string {
  return nodes.map((n) => (n.t === 'text' || n.t === 'code' ? n.v : inlineText(n.c))).join('');
}
