/**
 * Markdown → blocks for pasting. Pure function, no app imports (unit-checked by a node script).
 */
export type PastedBlock = {
  type: 'text' | 'h1' | 'h2' | 'h3' | 'bullet' | 'numbered' | 'todo' | 'quote' | 'code' | 'divider' | 'image';
  text: string;
  indent: number;
  checked?: boolean;
  image?: string;
};

const MAX_INDENT = 6;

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
    const fence = line.match(/^(```+|~~~+)\s*([\w+-]*)\s*$/);
    if (fence) {
      const close = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(close)) {
        body.push(lines[i].startsWith(ws) ? lines[i].slice(ws.length) : lines[i]);
        i++;
      }
      i++; // skip closing fence (or end of input)
      out.push({ type: 'code', text: body.join('\n'), indent });
      continue;
    }

    let b: PastedBlock | null = null;
    let mm: RegExpMatchArray | null;
    if ((mm = line.match(/^(#{1,6})\s+(.*)$/))) {
      const level = Math.min(3, mm[1].length);
      b = { type: (`h${level}` as 'h1' | 'h2' | 'h3'), text: mm[2].replace(/\s+#+\s*$/, ''), indent: 0 };
    } else if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      b = { type: 'divider', text: '', indent: 0 };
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
    out.push(b);
    i++;
  }
  return out;
}
