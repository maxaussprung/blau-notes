/**
 * Markdown (GFM) tables ⇄ rows of cell strings. Pure functions, no app imports
 * (unit-checked by scripts/check-markdown-table.ts).
 *
 * Cells are single-line in Markdown: a line break inside a cell is written as `<br>`, a pipe as `\|`.
 */
export type MarkdownTable = { rows: string[][]; header: boolean };

const escapeCell = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

function unescapeCell(s: string): string {
  return s
    .trim()
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\([\\|])/g, '$1');
}

/**
 * Rows of cell text → a Markdown table. GFM always has a header line: without a header row it is
 * left empty, so `parseMarkdownTable` gives `header: false` back.
 */
export function tableToMarkdown(rows: string[][], header: boolean): string {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const line = (r: string[]) => '| ' + Array.from({ length: cols }, (_, i) => escapeCell(r[i] ?? '')).join(' | ') + ' |';
  const sep = '|' + Array.from({ length: cols }, () => ' --- ').join('|') + '|';
  const head = header && rows.length ? rows[0] : [];
  const body = header ? rows.slice(1) : rows;
  return [line(head), sep, ...body.map(line)].join('\n');
}

/** Splits one table line on unescaped pipes, dropping the optional outer pipes; cells unescaped (`<br>`, `\|`, `\\`). */
export function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      cur += ch + s[i + 1];
      i++;
    } else if (ch === '|') {
      cells.push(cur);
      cur = '';
    } else cur += ch;
  }
  cells.push(cur);
  return cells.map(unescapeCell);
}

/** `| --- | :-: |`, `-|-`, … (checked cell by cell: a regex over the whole line backtracks badly on long whitespace). */
export function isSeparatorRow(line: string): boolean {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').every((c) => /^:?-+:?$/.test(c.trim()));
}

/** Is this (whole, trimmed) text a single Markdown table? */
export function looksLikeMarkdownTable(text: string): boolean {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n');
  return lines.length >= 2 && lines[0].includes('|') && isSeparatorRow(lines[1]) && lines.every((l) => l.includes('|'));
}

/**
 * A Markdown table → rows of cell strings, padded to the same number of columns.
 * `header` is false when the header line is empty (how `tableToMarkdown` writes header-less tables).
 * Returns null when the text isn't a table.
 */
export function parseMarkdownTable(text: string): MarkdownTable | null {
  if (!looksLikeMarkdownTable(text)) return null;
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n');
  const head = splitTableRow(lines[0]);
  const body = lines.slice(2).filter((l) => l.trim()).map(splitTableRow);
  const cols = Math.max(head.length, splitTableRow(lines[1]).length, ...body.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: cols }, (_, i) => r[i] ?? '');
  const header = head.some((c) => c !== '');
  const rows = (header ? [head, ...body] : body).map(pad);
  return { rows: rows.length ? rows : [pad([])], header };
}
