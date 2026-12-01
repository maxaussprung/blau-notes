/**
 * Rich clipboard HTML → blocks (Jira, Confluence, Claude chat, Google Docs, web pages).
 * The converter only needs a tiny DOM subset (see DomNode), so it runs on a DOMParser document
 * in the browser and on a minimal parsed tree in the node check script. No app imports.
 */
import { looksLikeMarkdown, parseMarkdown, type PastedBlock, tableToBlocks } from './pasteMarkdown.ts';

export type DomNode = {
  nodeType: number; // 1 element, 3 text
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<DomNode>;
  getAttribute?: (name: string) => string | null;
};

const MAX_INDENT = 6;
const BLOCK = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BODY', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
  'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'HTML', 'LI', 'MAIN', 'NAV', 'OL', 'P',
  'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
]);
const SKIP = new Set(['HEAD', 'SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'META', 'LINK', 'TITLE', 'SVG', 'BUTTON', 'COLGROUP', 'CANVAS']);
/** Children of a list item that become their own blocks under the item. */
const STRUCTURAL = new Set(['UL', 'OL', 'PRE', 'TABLE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR']);

const name = (n: DomNode) => n.nodeName.toUpperCase();
const attr = (n: DomNode, a: string) => n.getAttribute?.(a) ?? null;
const kids = (n: DomNode) => Array.from(n.childNodes);
const isEl = (n: DomNode) => n.nodeType === 1;
const hasClass = (n: DomNode, re: RegExp) => re.test(attr(n, 'class') ?? '');
const clean = (s: string) =>
  s.replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
const imageSrc = (n: DomNode) => {
  const src = attr(n, 'src') ?? '';
  return /^(https?:\/\/|data:image\/)/i.test(src) ? src : null;
};

function some(n: DomNode, test: (d: DomNode) => boolean): boolean {
  return kids(n).some((c) => isEl(c) && (test(c) || some(c, test)));
}
const hasBlockInside = (n: DomNode) => some(n, (d) => BLOCK.has(name(d)) || attr(d, 'data-task-state') !== null);

/** A checklist container (GitHub/Claude task list, Confluence inline tasks, Atlassian editor). */
const isTaskList = (n: DomNode) =>
  attr(n, 'data-task-list-local-id') !== null || hasClass(n, /\b(inline-task-list|task-list|contains-task-list)\b/);
const isList = (n: DomNode) => name(n) === 'UL' || name(n) === 'OL' || attr(n, 'data-task-list-local-id') !== null;

type Marks = { b?: boolean; i?: boolean; s?: boolean; code?: boolean; link?: boolean };
type Ctx = { indent: number; quote: boolean };

function wrap(inner: string, m: string): string {
  const t = inner.trim();
  if (!t) return inner;
  const lead = inner.match(/^\s*/)![0];
  const trail = inner.match(/\s*$/)![0];
  return `${lead}${m}${t}${m}${trail}`;
}

/** Raw text (code): keeps whitespace, <br> and line elements become newlines. */
function rawText(n: DomNode): string {
  if (n.nodeType === 3) return (n.nodeValue ?? '').replace(/ /g, ' ');
  if (!isEl(n) || SKIP.has(name(n))) return '';
  if (name(n) === 'BR') return '\n';
  const inner = kids(n).map(rawText).join('');
  return BLOCK.has(name(n)) && inner && !inner.endsWith('\n') ? inner + '\n' : inner;
}

/** Inline content as inline Markdown (bold, italic, code, strike, links). Images are collected. */
function inline(n: DomNode, m: Marks, images: PastedBlock[]): string {
  if (n.nodeType === 3) return (n.nodeValue ?? '').replace(/\s+/g, ' ');
  if (!isEl(n)) return '';
  const tag = name(n);
  if (SKIP.has(tag) || tag === 'INPUT') return '';
  if (tag === 'BR') return '\n';
  if (tag === 'IMG') {
    const src = imageSrc(n);
    if (src) images.push({ type: 'image', text: attr(n, 'alt') ?? '', indent: 0, image: src });
    return '';
  }
  const inner = (next: Marks) => kids(n).map((c) => inline(c, next, images)).join('');
  switch (tag) {
    case 'STRONG':
    case 'B': {
      // Google Docs wraps everything in <b style="font-weight:normal">.
      if (/font-weight:\s*(normal|[1-5]00)\b/.test(attr(n, 'style') ?? '') || m.b) return inner(m);
      return wrap(inner({ ...m, b: true }), '**');
    }
    case 'EM':
    case 'I':
      return m.i ? inner(m) : wrap(inner({ ...m, i: true }), '*');
    case 'S':
    case 'DEL':
    case 'STRIKE':
      return m.s ? inner(m) : wrap(inner({ ...m, s: true }), '~~');
    case 'CODE':
    case 'KBD':
    case 'SAMP':
    case 'TT': {
      if (m.code) return rawText(n);
      const t = rawText(n).replace(/\s+/g, ' ');
      return t.trim() ? wrap(t, '`') : t;
    }
    case 'A': {
      const href = attr(n, 'href') ?? '';
      const text = inner({ ...m, link: true });
      if (m.link || !/^(https?:|mailto:)/i.test(href) || !text.trim()) return text;
      const lead = text.match(/^\s*/)![0];
      const trail = text.match(/\s*$/)![0];
      return `${lead}[${text.trim()}](${href.replace(/\)/g, '%29').replace(/ /g, '%20')})${trail}`;
    }
    default: {
      const s = inner(m);
      // Block elements met while flattening (e.g. two <p> in one list item) are separate lines.
      return BLOCK.has(tag) ? `\n${s}\n` : s;
    }
  }
}

class Converter {
  out: PastedBlock[] = [];

  /** A run of inline nodes at block level → one text/quote block (+ images found in it). */
  text(nodes: DomNode[], ctx: Ctx, type?: PastedBlock['type']) {
    const images: PastedBlock[] = [];
    const s = clean(nodes.map((c) => inline(c, {}, images)).join(''));
    if (s) this.out.push({ type: type ?? (ctx.quote ? 'quote' : 'text'), text: s, indent: ctx.indent });
    for (const img of images) this.out.push({ ...img, indent: ctx.indent });
  }

  blocks(nodes: DomNode[], ctx: Ctx) {
    let run: DomNode[] = [];
    const flush = () => {
      if (run.length) this.text(run, ctx);
      run = [];
    };
    for (const c of nodes) {
      if (c.nodeType === 3) {
        run.push(c);
        continue;
      }
      if (!isEl(c) || SKIP.has(name(c))) continue;
      const tag = name(c);
      if (BLOCK.has(tag) || tag === 'IMG' || attr(c, 'data-task-state') !== null || attr(c, 'data-task-list-local-id') !== null) {
        flush();
        this.element(c, ctx);
      } else if (hasBlockInside(c)) {
        // Inline wrapper around blocks (Google Docs' <b id="docs-internal-guid">, <span><div>…).
        flush();
        this.blocks(kids(c), ctx);
      } else run.push(c);
    }
    flush();
  }

  element(el: DomNode, ctx: Ctx) {
    const tag = name(el);
    if (attr(el, 'data-task-state') !== null && tag !== 'LI') return this.item(el, ctx, false, true);
    if (isList(el)) return this.list(el, ctx);
    switch (tag) {
      case 'H1':
      case 'H2':
      case 'H3':
      case 'H4':
      case 'H5':
      case 'H6': {
        const level = Math.min(3, Number(tag[1]));
        return this.text(kids(el), { indent: 0, quote: false }, `h${level}` as PastedBlock['type']);
      }
      case 'HR':
        return void this.out.push({ type: 'divider', text: '', indent: 0 });
      case 'PRE': {
        // Prefer the <code> inside (Claude/GitHub put a language label + copy button next to it).
        let code: DomNode | null = null;
        const find = (n: DomNode) => {
          for (const c of kids(n)) {
            if (code) return;
            if (isEl(c) && name(c) === 'CODE') code = c;
            else if (isEl(c)) find(c);
          }
        };
        find(el);
        const text = rawText(code ?? el).replace(/^\n+|\s+$/g, '');
        if (text) this.out.push({ type: 'code', text, indent: ctx.indent });
        return;
      }
      case 'BLOCKQUOTE':
        return this.blocks(kids(el), { ...ctx, quote: true });
      case 'LI':
        return this.item(el, ctx, false, false);
      case 'TABLE':
        return this.table(el, ctx);
      case 'IMG': {
        const src = imageSrc(el);
        if (src) this.out.push({ type: 'image', text: attr(el, 'alt') ?? '', indent: ctx.indent, image: src });
        return;
      }
      default:
        return this.blocks(kids(el), ctx);
    }
  }

  list(el: DomNode, ctx: Ctx) {
    const ordered = name(el) === 'OL';
    const tasks = isTaskList(el);
    for (const c of kids(el)) {
      if (!isEl(c) || SKIP.has(name(c))) continue;
      // Invalid but common: a nested list directly inside the list.
      if (isList(c)) this.list(c, { ...ctx, indent: Math.min(MAX_INDENT, ctx.indent + 1) });
      else if (name(c) === 'LI' || attr(c, 'data-task-state') !== null) this.item(c, ctx, ordered, tasks);
      else this.blocks([c], ctx);
    }
  }

  item(li: DomNode, ctx: Ctx, ordered: boolean, taskList: boolean) {
    // Flatten wrappers (<li><div><p>text</p><ul>…</ul></div></li>) so nested lists are found.
    const flat: DomNode[] = [];
    const add = (nodes: DomNode[]) => {
      for (const c of nodes) {
        if (isEl(c) && !STRUCTURAL.has(name(c)) && !isList(c) && some(c, (d) => STRUCTURAL.has(name(d)) || isList(d))) add(kids(c));
        else flat.push(c);
      }
    };
    add(kids(li));
    const split = flat.findIndex((c) => isEl(c) && (STRUCTURAL.has(name(c)) || isList(c)));
    const head = split < 0 ? flat : flat.slice(0, split);
    const rest = split < 0 ? [] : flat.slice(split);

    let checkbox: boolean | null = null;
    const findBox = (n: DomNode) => {
      if (isEl(n) && name(n) === 'INPUT' && (attr(n, 'type') ?? '').toLowerCase() === 'checkbox') checkbox = attr(n, 'checked') !== null;
      else if (isEl(n) && !isList(n)) kids(n).forEach(findBox);
    };
    head.forEach(findBox);
    const state = attr(li, 'data-task-state') ?? attr(li, 'aria-checked');
    let todo = checkbox !== null || state !== null || hasClass(li, /\btask-list-item\b/) || taskList;
    let checked = !!checkbox || /^(done|true)$/i.test(state ?? '') || (taskList && hasClass(li, /\bchecked\b/));

    const images: PastedBlock[] = [];
    let text = clean(head.map((c) => inline(c, {}, images)).join(''));
    const box = text.match(/^\[([ xX])\]\s+/);
    if (box) {
      todo = true;
      checked = box[1].toLowerCase() === 'x';
      text = text.slice(box[0].length);
    }
    const indent = Math.min(MAX_INDENT, ctx.indent);
    if (text || !rest.length) {
      this.out.push({ type: todo ? 'todo' : ordered ? 'numbered' : 'bullet', text, indent, ...(todo ? { checked } : {}) });
    }
    for (const img of images) this.out.push({ ...img, indent: Math.min(MAX_INDENT, indent + 1) });
    if (rest.length) this.blocks(rest, { quote: false, indent: Math.min(MAX_INDENT, indent + 1) });
  }

  table(el: DomNode, ctx: Ctx) {
    const rows: string[][] = [];
    let header = false;
    const walk = (n: DomNode, inHead: boolean) => {
      for (const c of kids(n)) {
        if (!isEl(c)) continue;
        const tag = name(c);
        if (tag === 'TABLE') continue; // nested tables stay inside their cell's text
        if (tag === 'TR') {
          const cells = kids(c).filter((d) => isEl(d) && (name(d) === 'TD' || name(d) === 'TH'));
          if (!rows.length) header = inHead || (cells.length > 0 && cells.every((d) => name(d) === 'TH'));
          rows.push(cells.map((d) => clean(inline(d, {}, [])).replace(/\n+/g, ' ')));
        } else walk(c, inHead || tag === 'THEAD');
      }
    };
    walk(el, false);
    this.out.push(...tableToBlocks(rows, { header, indent: ctx.indent }));
  }
}

/** Convert a parsed HTML body (or any element) into blocks. */
export function domToBlocks(root: DomNode): PastedBlock[] {
  const c = new Converter();
  c.blocks(kids(root), { indent: 0, quote: false });
  return c.out;
}

/** Browser only: parse clipboard HTML (inert, nothing loads or runs) and convert it. */
export function htmlToBlocks(html: string): PastedBlock[] | null {
  if (typeof DOMParser === 'undefined' || !html.trim()) return null;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return domToBlocks(doc.body as unknown as DomNode);
  } catch {
    return null;
  }
}

const INLINE_MARK = /\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|(?<![*\w])\*[^*\n]+\*(?!\*)/g;

/** How much structure and formatting a conversion kept. */
function richness(blocks: PastedBlock[]): number {
  let n = 0;
  for (const b of blocks) {
    if (b.type !== 'text') n += 3;
    n += b.indent;
    n += ((b.rows ? b.rows.flat().join(' ') : b.text).match(INLINE_MARK) ?? []).length;
  }
  return n;
}
const visible = (blocks: PastedBlock[]) =>
  blocks.reduce((n, b) => n + (b.rows ? b.rows.flat().join('') : b.text).replace(/[\s*_`~#>|[\]()-]/g, '').length, 0);

export type PasteChoice =
  | { kind: 'native' } // let the text field take the plain text
  | { kind: 'inline'; text: string } // insert inline Markdown at the cursor
  | { kind: 'blocks'; blocks: PastedBlock[]; from: 'markdown' | 'html' };

/**
 * Decide what a paste becomes. Plain text is parsed as Markdown (Claude's copy button, .md
 * files); text/html wins when it carries more structure or formatting (Jira, Confluence,
 * Claude/web selections, whose plain text has lost the Markdown markers).
 * `atStart`: nothing but whitespace before the cursor.
 */
export function choosePaste(plain: string, htmlBlocks: PastedBlock[] | null, atStart: boolean): PasteChoice {
  const md = plain ? parseMarkdown(plain) : [];
  const useHtml =
    !!htmlBlocks?.length &&
    (!md.length || (richness(htmlBlocks) > richness(md) && visible(htmlBlocks) >= visible(md) * 0.6));
  if (useHtml) {
    const blocks = htmlBlocks!;
    if (blocks.length > 1 || (atStart && (blocks[0].type !== 'text' || blocks[0].indent > 0))) return { kind: 'blocks', blocks, from: 'html' };
    if (blocks[0].type === 'divider' || blocks[0].type === 'image') return { kind: 'blocks', blocks, from: 'html' };
    const text = blocks[0].text;
    return text === plain ? { kind: 'native' } : { kind: 'inline', text };
  }
  if (!plain.includes('\n') && !(atStart && looksLikeMarkdown(plain))) return { kind: 'native' };
  return { kind: 'blocks', blocks: md, from: 'markdown' };
}
