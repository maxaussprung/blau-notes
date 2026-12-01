/**
 * What a paste into a table cell fills: a grid of cells, or null for an ordinary paste into the
 * cell (single values, multi-line plain text). Pure, no app imports (checked by
 * scripts/check-paste-html.ts).
 */
import { parseMarkdownTable } from './markdownTable.ts';
import type { PastedBlock } from './pasteMarkdown.ts';

/** Tab-separated values (spreadsheets). Quoted cells may hold tabs, newlines and `""`. */
export function parseTsv(text: string): string[][] | null {
  const s = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!s.includes('\t')) return null;
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  for (;;) {
    let cell: string | undefined;
    if (s[i] === '"') {
      // Quoted cell: up to the closing quote that is followed by a tab, a newline or the end.
      let j = i + 1;
      let quoted = '';
      while (j < s.length) {
        if (s[j] === '"' && s[j + 1] === '"') {
          quoted += '"';
          j += 2;
        } else if (s[j] === '"') {
          if (j + 1 >= s.length || s[j + 1] === '\t' || s[j + 1] === '\n') {
            cell = quoted;
            i = j + 1;
          }
          break;
        } else quoted += s[j++];
      }
    }
    if (cell === undefined) {
      const end = s.slice(i).search(/[\t\n]/);
      const stop = end < 0 ? s.length : i + end;
      cell = s.slice(i, stop);
      i = stop;
    }
    row.push(cell.trim());
    if (i >= s.length) break;
    if (s[i] === '\n') {
      rows.push(row);
      row = [];
    }
    i++;
  }
  rows.push(row);
  const cols = Math.max(...rows.map((r) => r.length));
  return rows.map((r) => Array.from({ length: cols }, (_, k) => r[k] ?? ''));
}

/**
 * The grid a paste fills, starting at the current cell: a single table from the HTML (keeps
 * links and formatting), else TSV from a spreadsheet, else a Markdown table. A single cell is no
 * grid (pasted as text).
 */
export function pastedGrid(plain: string, htmlBlocks: PastedBlock[] | null): string[][] | null {
  let grid: string[][] | null = null;
  const tables = htmlBlocks?.filter((b) => b.type === 'table') ?? [];
  if (tables.length === 1 && tables[0].rows?.length && htmlBlocks!.every((b) => b.type === 'table' || b.type === 'image')) {
    grid = tables[0].rows;
  } else grid = parseTsv(plain) ?? parseMarkdownTable(plain)?.rows ?? null;
  if (!grid || !grid.length) return null;
  if (grid.length === 1 && grid[0].length <= 1) return null;
  return grid;
}
