/**
 * Links in inline Markdown (pure functions – no store, no React; tested by scripts/check-links.ts).
 *
 * - External link: `[text](https://…)`; bare URLs (http/https, www.) are linked when rendering only,
 *   the stored text stays as typed.
 * - Page link: `[Title](page:<pageId>)` – points at any page without owning it (only a `page` block
 *   owns a page). The title in the text is a fallback; the app shows the target's current title.
 */

export const PAGE_SCHEME = 'page:';

export const pageHref = (pageId: string) => PAGE_SCHEME + pageId;

/** Page id of a `page:` href, or undefined for any other href. */
export function pageIdOf(href: string): string | undefined {
  return href.startsWith(PAGE_SCHEME) && href.length > PAGE_SCHEME.length ? href.slice(PAGE_SCHEME.length) : undefined;
}

const PAGE_LINK_RE = /\[[^\]\n]+\]\(page:([^)\s]+)\)/g;

/** Ids of the pages a text links to (in order, without duplicates). */
export function pageLinkIds(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PAGE_LINK_RE)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** Does the text link to this page? */
export const linksToPage = (text: string, pageId: string) =>
  text.includes(`(${PAGE_SCHEME}${pageId})`) && pageLinkIds(text).includes(pageId);

/** `[text](href)` with text and href made safe for the inline tokenizer. */
export function linkMarkdown(text: string, href: string): string {
  const label = text.replace(/\n+/g, ' ').replace(/[[\]]/g, '').trim() || href;
  return `[${label}](${href.trim().replace(/\)/g, '%29').replace(/ /g, '%20')})`;
}

/** A pasted/typed string that is a single web address → its href (www. gets https://), else null. */
export function asUrl(s: string): string | null {
  const v = s.trim();
  if (!v || /\s/.test(v)) return null;
  if (/^(https?:\/\/|mailto:)\S+$/i.test(v)) return v;
  if (/^www\.[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(v)) return 'https://' + v;
  return null;
}

/** Like asUrl, but also takes a bare domain ("example.com/x") – for the link dialog, where a URL is expected. */
export function asLooseUrl(s: string): string | null {
  const strict = asUrl(s);
  if (strict) return strict;
  const v = s.trim();
  return /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(v) ? 'https://' + v : null;
}

/**
 * Wrap `value[start..end]` as a link (nothing selected: the label is `label` or the href itself).
 * Returns the new text and the caret position right after the link.
 */
export function wrapLink(value: string, start: number, end: number, href: string, label?: string): { text: string; caret: number } {
  const a = Math.max(0, Math.min(start, end));
  const b = Math.min(value.length, Math.max(start, end));
  const selected = value.slice(a, b);
  const link = linkMarkdown(selected.trim() ? selected : label || href, href);
  return { text: value.slice(0, a) + link + value.slice(b), caret: a + link.length };
}

/**
 * An open page-link trigger right before the caret: `[[query` or `@query` (the `@` at the start
 * or after a space, so e-mail addresses don't trigger). Returns where the trigger starts.
 */
export function pageTrigger(value: string, caret: number): { start: number; query: string; kind: '[[' | '@' } | null {
  const before = value.slice(0, caret);
  const line = before.slice(before.lastIndexOf('\n') + 1);
  const lineStart = before.length - line.length;
  const bb = line.lastIndexOf('[[');
  if (bb >= 0) {
    const query = line.slice(bb + 2);
    if (!/[[\]]/.test(query) && query.length <= 60) return { start: lineStart + bb, query, kind: '[[' };
  }
  const at = line.lastIndexOf('@');
  if (at >= 0 && (at === 0 || /\s/.test(line[at - 1]))) {
    const query = line.slice(at + 1);
    // Up to three words; a double space or punctuation-only end closes it.
    if (query.length <= 40 && !/^\s/.test(query) && !/\s\s/.test(query) && query.split(' ').length <= 3) {
      return { start: lineStart + at, query, kind: '@' };
    }
  }
  return null;
}

/** Simple ranking for the page picker: prefix of the title, then a word start, then anywhere. */
export function matchScore(title: string, query: string): number {
  const t = title.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  if (t === q) return 4;
  if (t.startsWith(q)) return 3;
  if (t.split(/[\s\-_/]+/).some((w) => w.startsWith(q))) return 2;
  return t.includes(q) ? 1 : 0;
}

// ---------- inline Markdown tokens ----------

export type Token =
  | { t: 'text'; v: string }
  | { t: 'bold' | 'italic' | 'code' | 'strike'; v: string }
  | { t: 'link'; v: string; href: string; auto?: boolean };

const URL_SRC = String.raw`(?:https?:\/\/|www\.)[^\s<>"[\]]+`;
const RE = new RegExp(
  String.raw`(\*\*[^*\n]+\*\*|__[^_\n]+__|` + '`[^`\\n]+`' + String.raw`|~~[^~\n]+~~|\[[^\]\n]+\]\([^)\s]+\)|${URL_SRC}|\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)`,
  'gi',
);

/** Trailing punctuation isn't part of a bare URL ("see https://x.org."); a ")" only if unbalanced. */
function trimUrl(url: string): string {
  let u = url;
  for (;;) {
    const last = u[u.length - 1];
    if (/[.,;:!?'"*_~]/.test(last)) u = u.slice(0, -1);
    else if (last === ')' && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1);
    else return u;
  }
}

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  const text = (v: string) => {
    if (!v) return;
    const prev = out[out.length - 1];
    if (prev?.t === 'text') prev.v += v;
    else out.push({ t: 'text', v });
  };
  for (const m of src.matchAll(RE)) {
    const s = m[0];
    const i = m.index ?? 0;
    if (i < last) continue; // inside a trimmed bare URL's tail
    text(src.slice(last, i));
    if (/^(https?:\/\/|www\.)/i.test(s)) {
      const url = trimUrl(s);
      // Part of a word ("foowww.x") or nothing left after trimming: plain text.
      if (url.length < (/^www\./i.test(url) ? 5 : 9) || (i > 0 && /[\w@/.]/.test(src[i - 1]))) text(s);
      else {
        out.push({ t: 'link', v: url, href: /^www\./i.test(url) ? 'https://' + url : url, auto: true });
        last = i + url.length;
        continue;
      }
    } else if (s.startsWith('**') || s.startsWith('__')) out.push({ t: 'bold', v: s.slice(2, -2) });
    else if (s.startsWith('`')) out.push({ t: 'code', v: s.slice(1, -1) });
    else if (s.startsWith('~~')) out.push({ t: 'strike', v: s.slice(2, -2) });
    else if (s.startsWith('[')) {
      const mm = s.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      out.push({ t: 'link', v: mm[1], href: mm[2] });
    } else out.push({ t: 'italic', v: s.slice(1, -1) });
    last = i + s.length;
  }
  text(src.slice(last));
  return out;
}
