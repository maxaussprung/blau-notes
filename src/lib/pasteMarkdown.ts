/**
 * Markdown → blocks for pasting. Pure function, no app imports (unit-checked by a node script).
 */
import { fenceLang } from './codeLangs.ts';
import { isSeparatorRow, splitTableRow } from './markdownTable.ts';

export type PastedBlock = {
  type: 'text' | 'h1' | 'h2' | 'h3' | 'bullet' | 'numbered' | 'todo' | 'task' | 'quote' | 'code' | 'divider' | 'image' | 'table';
  text: string;
  indent: number;
  checked?: boolean;
  /** to-do ('task'): due date 'YYYY-MM-DD' – from `- [ ] text (due 2026-12-08)`, how to-dos are copied. */
  due?: string;
  /** code: language id from the fence's info string (```ts) or a `language-ts` class – only the ones we highlight. */
  lang?: string;
  image?: string;
  /** table: rows of cell text (inline Markdown), all the same length. */
  rows?: string[][];
  /** table: the first row is a header. */
  header?: boolean;
};

const MAX_INDENT = 6;

/**
 * A fenced code block whose fence is longer than any backtick run inside, indented with `pad` (pastes back as one
 * block), with the language after the opening fence (```ts).
 */
export function codeFence(text: string, pad = '', lang = ''): string {
  const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((r) => r.length + 1)));
  return [fence + (/^[\w+#-]+$/.test(lang) ? lang : ''), ...text.split('\n'), fence].map((l) => pad + l).join('\n');
}

/**
 * Tables → a table block. Markdown pipe tables and HTML tables (Jira, Confluence, Claude,
 * Google Docs) all end up here as rows of cell strings (inline Markdown). Empty rows are dropped,
 * short rows padded.
 */
export function tableToBlocks(rows: string[][], opts: { header: boolean; indent: number }): PastedBlock[] {
  const kept = rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c));
  if (!kept.length) return [];
  const cols = Math.max(...kept.map((r) => r.length));
  const padded = kept.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? ''));
  // A header row that was dropped as empty no longer heads the table.
  const header = !!opts.header && !!rows[0]?.some((c) => c.trim());
  // The header row is drawn semibold already: drop bold that wraps a whole header cell.
  if (header) padded[0] = padded[0].map((c) => c.replace(/^\*\*([^*]+)\*\*$/, '$1'));
  return [{ type: 'table', text: '', indent: opts.indent, rows: padded, header }];
}


/** Leading whitespace → indent level (tab = 1 level, 2–4 spaces = 1 level). */
function indentOf(ws: string, unit: number): number {
  let cols = 0;
  for (const ch of ws) cols += ch === '\t' ? unit : 1;
  return Math.min(MAX_INDENT, Math.floor(cols / unit));
}

/** Smallest non-zero space indent used by list items (2 or 4 usually). */
function detectUnit(lines: string[]): number {
  let unit = 0;
  for (const l of lines) {
    const m = l.match(/^( +)(?:[-*+]|\d+[.)])\s/);
    if (m) unit = unit ? Math.min(unit, m[1].length) : m[1].length;
  }
  return Math.max(2, Math.min(unit || 2, 4));
}

/** Does this text look like Markdown that should become several/special blocks? */
export function looksLikeMarkdown(text: string): boolean {
  if (text.includes('\n')) return true;
  return /^(#{1,3}\s|[-*+]\s|\d+[.)]\s|>\s|```|---\s*$|\*\*\*\s*$|!\[[^\]]*\]\([^)]+\)\s*$)/.test(text.trimStart());
}

export function parseMarkdown(input: string): PastedBlock[] {
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  const unit = detectUnit(lines);
  const out: PastedBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const m = raw.match(/^(\s*)(.*)$/)!;
    const ws = m[1];
    const line = m[2];
    const indent = indentOf(ws, unit);

    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block: everything until the closing fence becomes ONE block.
    // Opening fence: ``` or ~~~ (or longer), optionally an info string (```js title="x"; no backticks in it for ```).
    const fence = line.match(/^(`{3,})[^`]*$/) ?? line.match(/^(~{3,}).*$/);
    if (fence) {
      // Closing fence: the same character, at least as long, nothing else on the line.
      const closes = (l: string) => {
        const t = l.trim();
        return t.length >= fence[1].length && t === fence[1][0].repeat(t.length);
      };
      const body: string[] = [];
      i++;
      while (i < lines.length && !closes(lines[i])) {
        body.push(lines[i].startsWith(ws) ? lines[i].slice(ws.length) : lines[i]);
        i++;
      }
      i++; // skip closing fence (or end of input)
      const lang = fenceLang(line.slice(fence[1].length));
      out.push(lang ? { type: 'code', text: body.join('\n'), indent, lang } : { type: 'code', text: body.join('\n'), indent });
      continue;
    }

    // Pipe table: header row, separator row, body rows.
    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|') && isSeparatorRow(lines[i + 1])) {
      const rows = [splitTableRow(line)];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(splitTableRow(lines[i++]));
      out.push(...tableToBlocks(rows, { header: true, indent }));
      continue;
    }

    let b: PastedBlock | null = null;
    let mm: RegExpMatchArray | null;
    if ((mm = line.match(/^(#{1,6})\s+(.*)$/))) {
      const level = Math.min(3, mm[1].length);
      b = { type: (`h${level}` as 'h1' | 'h2' | 'h3'), text: mm[2].replace(/\s+#+\s*$/, ''), indent };
    } else if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      b = { type: 'divider', text: '', indent: 0 };
    } else if ((mm = line.match(/^[-*+]\s+\[([ xX])\]\s*(.*?)\s+\(due (\d{4}-\d{2}-\d{2})\)\s*$/))) {
      // A to-do as this app copies it (a plain checkbox has no due date).
      b = { type: 'task', text: mm[2], indent, checked: mm[1].toLowerCase() === 'x', due: mm[3] };
    } else if ((mm = line.match(/^[-*+]\s+\[([ xX])\]\s*(.*)$/))) {
      b = { type: 'todo', text: mm[2], indent, checked: mm[1].toLowerCase() === 'x' };
    } else if ((mm = line.match(/^[-*+]\s+(.*)$/))) {
      b = { type: 'bullet', text: mm[1], indent };
    } else if ((mm = line.match(/^\d+[.)]\s+(.*)$/))) {
      b = { type: 'numbered', text: mm[1], indent };
    } else if ((mm = line.match(/^>\s?(.*)$/))) {
      b = { type: 'quote', text: mm[1], indent };
    } else if ((mm = line.match(/^!\[([^\]]*)\]\(\s*((?:https?:\/\/|data:image\/)[^)\s]+)\s*\)\s*$/))) {
      b = { type: 'image', text: mm[1], indent, image: mm[2] };
    } else {
      b = { type: 'text', text: line, indent };
    }
    i++;
    // A hard line break (two spaces or `\` at the end of the line – how blocks with a line break
    // are copied) continues the block on the next line, unless that line starts a block of its own.
    if (b.type !== 'divider' && b.type !== 'image') {
      while (hardBreak(lines[i - 1]) && i < lines.length && lines[i].trim() && !startsBlock(lines, i, b.type)) {
        const next = lines[i].trim();
        b.text = (b.text.endsWith('\\') ? b.text.slice(0, -1) : b.text.trimEnd()) + '\n' + (b.type === 'quote' ? next.replace(/^>\s?/, '') : next);
        i++;
      }
      // A to-do copied with a due date has it at the end of its last line.
      const due = b.type === 'todo' && b.text.includes('\n') ? b.text.match(/\s+\(due (\d{4}-\d{2}-\d{2})\)\s*$/) : null;
      if (due) b = { ...b, type: 'task', text: b.text.slice(0, due.index), due: due[1] };
    }
    out.push(b);
  }
  return out;
}

/** Ends with a hard line break (no regex: long runs of spaces would make one slow). */
const hardBreak = (line: string) => line.endsWith('  ') || line.endsWith('\\');

/** Does line `i` start a new block, rather than continue the one before (`> ` continues a quote)? */
function startsBlock(lines: string[], i: number, prevType: PastedBlock['type']): boolean {
  const line = lines[i].trim();
  if (/^>/.test(line)) return prevType !== 'quote';
  if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|') && isSeparatorRow(lines[i + 1])) return true;
  return /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|```|~~~|(-{3,}|\*{3,}|_{3,})\s*$|!\[[^\]]*\]\()/.test(line);
}
