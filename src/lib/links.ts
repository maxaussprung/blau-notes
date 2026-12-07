/**
 * Links in inline Markdown (pure functions – no store, no React; tested by scripts/check-links.ts).
 *
 * - External link: `[text](https://…)`; bare URLs (http/https, www.) are linked when rendering only,
 *   the stored text stays as typed.
 * - Page link: `[Title](page:<pageId>)` – points at any page without owning it (only a `page` block
 *   owns a page). The title in the text is a fallback; the app shows the target's current title.
 */

import { type Inline, inlineText, parseInline } from './inlineMarkdown.ts';

const PAGE_SCHEME = 'page:';

export const pageHref = (pageId: string) => PAGE_SCHEME + pageId;

/** Page id of a `page:` href, or undefined for any other href. */
export function pageIdOf(href: string): string | undefined {
  return href.startsWith(PAGE_SCHEME) && href.length > PAGE_SCHEME.length ? href.slice(PAGE_SCHEME.length) : undefined;
}

/** The app's deep-link scheme (app.json `expo.scheme`; kept from the old name on purpose). */
const APP_SCHEME = 'notesapp';

/** An http(s) origin other apps can reach (not the desktop app's own webview origin), else null. */
function webOrigin(origin?: string | null): string | null {
  if (!origin || !/^https?:\/\/[^/]+$/i.test(origin.replace(/\/+$/, ''))) return null;
  return /^https?:\/\/tauri\.localhost/i.test(origin) ? null : origin.replace(/\/+$/, '');
}

/**
 * A URL other apps can open for a page (copy as HTML): on the web, the web app's own address
 * (`https://notes.example/page/<id>` – opens the page wherever that web app is served); elsewhere
 * (desktop app, native) the deep link `notesapp://page/<id>` (Expo Router maps it to /page/<id>).
 */
export function pageShareUrl(pageId: string, origin?: string | null): string {
  const o = webOrigin(origin);
  const id = encodeURIComponent(pageId);
  return o ? `${o}/page/${id}` : `${APP_SCHEME}://page/${id}`;
}

/** The page id of a URL made by pageShareUrl (deep link, or a web URL on `origin`), else undefined. */
export function pageIdFromUrl(href: string, origin?: string | null): string | undefined {
  const v = href.trim();
  const deep = v.match(new RegExp(`^${APP_SCHEME}://page/([^/?#\\s]+)/?$`, 'i'));
  const o = webOrigin(origin);
  const web = o && v.toLowerCase().startsWith(o.toLowerCase() + '/page/') ? v.slice(o.length).match(/^\/page\/([^/?#\s]+)\/?$/) : null;
  const raw = (deep ?? web)?.[1];
  if (!raw) return undefined;
  try {
    const id = decodeURIComponent(raw);
    return /^[\w-]+$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Inline Markdown (as stored in blocks and cells) → HTML for other apps (via parseInline, so nesting,
 * escapes and `==highlight==` → `<mark>` match what the app shows; links only with safe hrefs). Page links become anchors
 * to `pageUrl(id)` (see pageShareUrl) with the page title as tooltip; pasting them back into the
 * app maps those URLs to `page:` links again (pasteHtml).
 */
export function inlineHtml(md: string, pageUrl: (pageId: string) => string): string {
  const TAG = { bold: 'strong', italic: 'em', strike: 's', highlight: 'mark' } as const;
  const html = (nodes: Inline[]): string =>
    nodes
      .map((n) => {
        switch (n.t) {
          case 'text':
            return escHtml(n.v).replace(/\n/g, '<br>');
          case 'code':
            return `<code>${escHtml(n.v)}</code>`;
          case 'link': {
            const id = pageIdOf(n.href);
            if (id) {
              const title = escHtml(inlineText(n.c));
              return `<a href="${escHtml(pageUrl(id))}" title="${title} (Blau Notes page)">${title}</a>`;
            }
            const href = safeHref(n.href);
            return href ? `<a href="${escHtml(href)}">${html(n.c)}</a>` : html(n.c);
          }
          default:
            return `<${TAG[n.t]}>${html(n.c)}</${TAG[n.t]}>`;
        }
      })
      .join('');
  return html(parseInline(md));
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

/** Like asUrl, but also takes a bare domain ("example.com/x") – for the ⌘K link field, where a URL is expected. */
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

/**
 * What the `[[` / `@` picker does for a trigger, given how many existing pages match its query:
 * `[[` stays open and may offer "New page …" (it creates the page and links it); `@` only links existing pages,
 * so it has no create row and is open only while a page matches (otherwise the "@" was just text).
 */
export function triggerPicker(kind: '[[' | '@', matches: number): { create: boolean; open: boolean } {
  return kind === '[[' ? { create: true, open: true } : { create: false, open: matches > 0 };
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

// ---------- safe hrefs ----------

/** Schemes a link may open. Anything else (javascript:, data:, vbscript:, file:, relative…) is inert. */
const SAFE_SCHEMES = ['http:', 'https:', 'mailto:', 'tel:'];

/**
 * The href to open for a link, or null when it must not be opened. Allows http(s), mailto, tel
 * (and `www.` → https); `page:` links are handled by the caller (pageIdOf). Control characters and
 * whitespace that browsers ignore inside a scheme ("java\tscript:") are stripped before checking.
 */
export function safeHref(href: string): string | null {
  const v = href.trim();
  if (!v) return null;
  const squashed = v.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g, '').toLowerCase();
  const scheme = squashed.match(/^([a-z][a-z0-9+.-]*):/)?.[1];
  if (!scheme) return /^www\.[^\s/]+\.[^\s]/i.test(v) ? 'https://' + v : null;
  if (!SAFE_SCHEMES.includes(scheme + ':')) return null;
  // The scheme must be written plainly (no hidden characters inside it).
  return v.toLowerCase().startsWith(scheme + ':') && !/[\u0000-\u001f\u007f]/.test(v) ? v : null;
}

// ---------- inline Markdown tokens ----------

export { parseInline, inlineText, type Inline } from './inlineMarkdown.ts';

/** Flat tokens (formatting reduced to its text) – a simple view of parseInline for checks. */
export type Token =
  | { t: 'text'; v: string }
  | { t: 'bold' | 'italic' | 'code' | 'strike' | 'highlight'; v: string }
  | { t: 'link'; v: string; href: string; auto?: boolean };

export function tokenize(src: string): Token[] {
  return parseInline(src).map((n): Token => {
    if (n.t === 'text' || n.t === 'code') return n;
    if (n.t === 'link') return { t: 'link', v: inlineText(n.c), href: n.href, ...(n.auto ? { auto: true } : {}) };
    return { t: n.t, v: inlineText(n.c) };
  });
}
