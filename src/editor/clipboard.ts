/**
 * Copy/paste of whole blocks (web/desktop). The clipboard gets three flavours:
 * - text/plain: Markdown, for any other app
 * - text/html: formatted HTML for rich editors, carrying the blocks as JSON in a data attribute
 * - application/x-simple-notes-blocks: the same JSON (exact types, indent, checked, images)
 * Pasting reads the JSON first, so blocks come back exactly, in any page.
 */
import { BlockType, ClipBlock } from '@/data/model';
import { isDesktopApp } from '@/lib/openUrl';
import { codeLang } from '@/lib/codeLangs';
import { isDateKey } from '@/lib/dueDate';
import { inlineHtml, pageShareUrl } from '@/lib/links';
import { tableToMarkdown } from '@/lib/markdownTable';
import { choosePaste, htmlToBlocks } from '@/lib/pasteHtml';
import { codeFence } from '@/lib/pasteMarkdown';

// Kept from the old app name (Simple Notes) so copy/paste works between old and new versions.
export const BLOCKS_MIME = 'application/x-simple-notes-blocks';
const ATTR = 'data-simple-notes-blocks';
const TYPES: BlockType[] = ['text', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'todo', 'task', 'quote', 'code', 'divider', 'image', 'table', 'page'];
const MAX_TABLE_CELLS = 10000;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const httpImage = (src?: string) => !!src && /^https?:\/\//i.test(src);

/**
 * Page links in copied HTML: the web app's URL for the page when running in a browser, else the
 * `notesapp://page/<id>` deep link (desktop app, native) – see pageShareUrl.
 */
const pageUrl = (id: string) =>
  pageShareUrl(id, !isDesktopApp && typeof location !== 'undefined' ? location.origin : null);
const inline = (md: string) => inlineHtml(md, pageUrl);

const subpageTitle = (b: ClipBlock) => `📄 ${b.subpage?.title || 'Untitled'}`;

export function blocksToMarkdown(blocks: ClipBlock[]): string {
  const counters: number[] = [];
  return blocks
    .map((b) => {
      const pad = '  '.repeat(b.indent);
      if (b.type === 'numbered') {
        counters.length = b.indent + 1;
        counters[b.indent] = (counters[b.indent] ?? 0) + 1;
      } else counters.length = b.indent;
      const text = b.text.replace(/\n/g, '  \n' + pad);
      switch (b.type) {
        case 'h1': return `${pad}# ${text}`;
        case 'h2': return `${pad}## ${text}`;
        case 'h3': return `${pad}### ${text}`;
        case 'bullet': return `${pad}- ${text}`;
        case 'numbered': return `${pad}${counters[b.indent]}. ${text}`;
        case 'todo': return `${pad}- [${b.checked ? 'x' : ' '}] ${text}`;
        case 'task': return `${pad}- [${b.checked ? 'x' : ' '}] ${text}${b.due ? ` (due ${b.due})` : ''}`;
        case 'quote': return `${pad}> ${text}`;
        case 'code': return codeFence(b.text, pad, b.lang);
        case 'divider': return '---';
        case 'table': return '\n' + tableToMarkdown(b.rows ?? [['']], !!b.header) + '\n'; // blank lines: parses as a table
        case 'image': return httpImage(b.image) ? `${pad}![${b.text}](${b.image})` : `${pad}[image]`;
        case 'page': return pad + subpageTitle(b);
        default: return pad + text;
      }
    })
    .join('\n');
}

function tableHtml(b: ClipBlock): string {
  const rows = b.rows ?? [];
  const cell = (tag: 'th' | 'td', c: string) => `<${tag}>${inline(c)}</${tag}>`;
  const tr = (r: string[], tag: 'th' | 'td') => `<tr>${r.map((c) => cell(tag, c)).join('')}</tr>`;
  const head = b.header && rows.length ? `<thead>${tr(rows[0], 'th')}</thead>` : '';
  const body = (b.header ? rows.slice(1) : rows).map((r) => tr(r, 'td')).join('');
  return `<table>${head}<tbody>${body}</tbody></table>`;
}

export function blocksToHtml(blocks: ClipBlock[]): string {
  return blocks
    .map((b) => {
      const style = b.indent ? ` style="margin-left:${b.indent * 24}px"` : '';
      const t = inline(b.text);
      switch (b.type) {
        case 'h1':
        case 'h2':
        case 'h3': return `<${b.type}>${t}</${b.type}>`;
        case 'bullet': return `<ul${style}><li>${t}</li></ul>`;
        case 'numbered': return `<ol${style}><li>${t}</li></ol>`;
        case 'todo': return `<p${style}>${b.checked ? '☑' : '☐'} ${t}</p>`;
        case 'task': return `<p${style}>${b.checked ? '☑' : '☐'} ${t}${b.due ? ` (due ${esc(b.due)})` : ''}</p>`;
        case 'quote': return `<blockquote${style}>${t}</blockquote>`;
        case 'code': return `<pre><code${b.lang ? ` class="language-${esc(b.lang)}"` : ''}>${esc(b.text)}</code></pre>`;
        case 'divider': return '<hr>';
        case 'table': return tableHtml(b);
        case 'image': return httpImage(b.image) ? `<p${style}><img src="${esc(b.image!)}" alt="${esc(b.text)}"></p>` : '';
        case 'page': return b.subpage?.pageId
          ? `<p${style}><a href="${esc(pageUrl(b.subpage.pageId))}">${esc(subpageTitle(b))}</a></p>`
          : `<p${style}>${esc(subpageTitle(b))}</p>`;
        default: return `<p${style}>${t}</p>`;
      }
    })
    .join('');
}

export function writeBlocks(dt: DataTransfer, blocks: ClipBlock[]) {
  const json = JSON.stringify({ v: 1, blocks });
  dt.setData('text/plain', blocksToMarkdown(blocks));
  dt.setData('text/html', `<div ${ATTR}="${esc(encodeURIComponent(json))}">${blocksToHtml(blocks)}</div>`);
  try {
    dt.setData(BLOCKS_MIME, json);
  } catch {
    // Some webviews only allow standard types; the HTML carries the blocks too.
  }
}

/** Blocks copied from this app (any page, any window), validated – clipboard data is untrusted. */
export function readBlocks(dt: DataTransfer): ClipBlock[] | null {
  let raw = '';
  try {
    raw = dt.getData(BLOCKS_MIME);
  } catch {}
  if (!raw) {
    const m = dt.getData('text/html').match(new RegExp(`${ATTR}="([^"]*)"`));
    if (!m) return null;
    try {
      raw = decodeURIComponent(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    } catch {
      return null;
    }
  }
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data?.blocks)) return null;
    const out: ClipBlock[] = [];
    for (const b of data.blocks) {
      if (!b || !TYPES.includes(b.type) || typeof b.text !== 'string') continue;
      const block: ClipBlock = { type: b.type, text: b.text, indent: Math.max(0, Math.min(6, Number(b.indent) || 0)), checked: !!b.checked };
      if (b.type === 'task' && isDateKey(b.due)) block.due = b.due;
      if (b.type === 'code' && codeLang(b.lang)) block.lang = codeLang(b.lang);
      if (b.type === 'image') {
        if (typeof b.image !== 'string' || !/^(https?:\/\/|data:image\/)/i.test(b.image)) continue;
        Object.assign(block, { image: b.image, imageWidth: Number(b.imageWidth) || 1, imageAspect: Number(b.imageAspect) || 1.5 });
      }
      if (b.type === 'table') {
        // Rows of strings only, rectangular, bounded.
        const rows = Array.isArray(b.rows) ? b.rows.filter((r: unknown) => Array.isArray(r)) : [];
        const cols = Math.max(1, ...rows.map((r: unknown[]) => r.length));
        if (!rows.length || rows.length * cols > MAX_TABLE_CELLS) continue;
        block.rows = rows.map((r: unknown[]) => Array.from({ length: cols }, (_, i) => (typeof r[i] === 'string' ? (r[i] as string) : '')));
        block.header = !!b.header;
      }
      if (b.type === 'page') {
        const s = b.subpage ?? {};
        block.subpage = { blockId: String(s.blockId ?? ''), pageId: String(s.pageId ?? ''), title: String(s.title ?? '') };
      }
      out.push(block);
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/** Anything else on the clipboard (Markdown, HTML, plain text) as blocks. */
export function readForeignBlocks(dt: DataTransfer): ClipBlock[] | null {
  const plain = dt.getData('text/plain');
  const html = dt.getData('text/html');
  const choice = choosePaste(plain, html ? htmlToBlocks(html) : null, true);
  if (choice.kind === 'blocks') return choice.blocks as ClipBlock[];
  const text = (choice.kind === 'inline' ? choice.text : plain).trim();
  return text ? [{ type: 'text', text, indent: 0 }] : null;
}
