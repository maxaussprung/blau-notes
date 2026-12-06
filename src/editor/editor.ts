/**
 * Editing operations used by the block editor. They operate directly on the store
 * and return what should be focused next.
 */
import {
  addBlock, Block, BlockType, blockGroup, expandSelection, getBlock, isTextType, liveBlockIds, MAX_INDENT, moveGroup, removeBlock, updateBlock,
} from '@/data/model';
import { store } from '@/data/store';
import { breakUndoStep } from './undo';

/** `cell`: for a table block, the cell to edit (row / column ids). */
export type FocusRequest = { id: string; caret: number | 'end'; n: number; cell?: { r: string; c: string } };

const CONTINUING: BlockType[] = ['bullet', 'numbered', 'todo', 'task'];

/** Last text selection of each block while editing ("Link…" in the block menu / toolbar uses it). */
export const lastSelection: Record<string, { start: number; end: number }> = {};

let seq = 0;
export const focusReq = (id: string, caret: number | 'end', cell?: { r: string; c: string }): FocusRequest =>
  cell ? { id, caret, n: ++seq, cell } : { id, caret, n: ++seq };

/**
 * Keyboard "Move up / down" (⌘/Ctrl+Shift+↑/↓, Alt+Shift+↑/↓): the blocks (with the blocks indented under
 * them) move past the block above / below – together with that block's own indented blocks, so they never land
 * between a block and its children. Returns false when they're already at the top / bottom.
 */
export function moveBlocksBy(ids: string[], dir: -1 | 1): boolean {
  const first = getBlock(ids[0] ?? '');
  if (!first) return false;
  const group = ids.length > 1 ? expandSelection(ids) : blockGroup(ids[0]);
  const all = liveBlockIds(first.pageId);
  const i0 = all.indexOf(group[0]);
  const iN = all.indexOf(group[group.length - 1]);
  if (i0 < 0 || iN < 0) return false;
  if (dir < 0) {
    if (i0 === 0) return false;
    // Before the start of the group the row above belongs to: the nearest block above that isn't indented deeper.
    const indent = getBlock(group[0])?.indent ?? 0;
    let j = i0 - 1;
    while (j > 0 && (getBlock(all[j])?.indent ?? 0) > indent) j--;
    moveGroup(group, all[j]);
  } else {
    if (iN >= all.length - 1) return false;
    // After the block below and everything indented under it.
    const below = blockGroup(all[iN + 1]).length;
    moveGroup(group, all[iN + 1 + below] ?? null);
  }
  return true;
}

/** The link (`[text](href)`, `<url>` or a bare URL) around `caret` in a block's Markdown, if any. */
export function linkAt(text: string, caret: number): string | null {
  const res = [/\[(?:[^\]\\]|\\.)*\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g, /<((?:https?|mailto|tel):[^\s<>]+)>/g, /(?:https?:\/\/|www\.)[^\s<>"[\]`]+/gi];
  for (const re of res) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      if (caret < start || caret > start + m[0].length) continue;
      const href = m[1] ?? m[0].replace(/[.,;:!?'"*_~]+$/, '');
      return /^www\./i.test(href) ? `https://${href}` : href;
    }
  }
  return null;
}

/**
 * Enter or a multi-line paste: the block keeps the first text, each further one becomes a block below.
 * `lines` as an array (see splitOnInput in ./keys) keeps soft line breaks (Shift+Enter) inside a text;
 * a string is split at every line break.
 */
export function splitLines(id: string, lines: string | string[]): FocusRequest | null {
  const b = getBlock(id);
  if (!b) return null;
  const parts = typeof lines === 'string' ? lines.split('\n') : lines;
  if (!parts.length) return null;
  const [first, ...rest] = parts;

  // Enter on an empty list item ends the list instead of creating another item.
  if (parts.length === 2 && first === '' && rest[0] === '' && CONTINUING.includes(b.type)) {
    if (b.indent > 0) updateBlock(id, { indent: b.indent - 1, text: '' });
    else updateBlock(id, { type: 'text', text: '' });
    return focusReq(id, 0);
  }

  const nextType: BlockType = CONTINUING.includes(b.type) ? b.type : 'text';
  // Enter at the very start of a to-do with a due date: the date stays with the text (the block
  // below); the new empty to-do above has none.
  const dueMoves = parts.length === 2 && first === '' && b.type === 'task' && !!b.due;
  let last = id;
  store.transaction(() => {
    updateBlock(id, dueMoves ? { text: first, due: '' } : { text: first });
    for (const line of rest) {
      last = addBlock(b.pageId, last, { type: nextType, indent: b.indent, text: line, ...(dueMoves ? { due: b.due } : {}) });
    }
  });
  return focusReq(last, parts.length === 2 ? 0 : 'end');
}

/** Previous block that takes the caret (text or table). */
export function prevTextBlock(id: string): string | undefined {
  const b = getBlock(id);
  if (!b) return;
  const ids = liveBlockIds(b.pageId);
  for (let i = ids.indexOf(id) - 1; i >= 0; i--) {
    const p = getBlock(ids[i]);
    if (p && (isTextType(p.type) || p.type === 'table')) return ids[i]; // a table focuses a cell
  }
}

/** Next block that takes the caret (text or table). */
export function nextTextBlock(id: string): string | undefined {
  const b = getBlock(id);
  if (!b) return;
  const ids = liveBlockIds(b.pageId);
  for (let i = ids.indexOf(id) + 1; i < ids.length; i++) {
    const p = getBlock(ids[i]);
    if (p && (isTextType(p.type) || p.type === 'table')) return ids[i]; // a table focuses a cell
  }
}

/** Backspace with the caret at the very start of a block. */
export function backspaceAtStart(id: string): FocusRequest | null {
  const b = getBlock(id);
  if (!b) return null;
  if (b.type !== 'text') {
    updateBlock(id, { type: 'text' });
    return focusReq(id, 0);
  }
  if (b.indent > 0) {
    updateBlock(id, { indent: b.indent - 1 });
    return focusReq(id, 0);
  }
  const ids = liveBlockIds(b.pageId);
  const prevId = ids[ids.indexOf(id) - 1];
  if (!prevId) return null;
  const prev = getBlock(prevId)!;
  if (isTextType(prev.type)) {
    const caret = prev.text.length;
    store.transaction(() => {
      updateBlock(prevId, { text: prev.text + b.text });
      removeBlock(id);
    });
    return focusReq(prevId, caret);
  }
  // Previous block is an image/divider/page: an empty block just disappears.
  if (!b.text) {
    removeBlock(id);
    const p = prev.type === 'table' ? prevId : prevTextBlock(prevId);
    return p ? focusReq(p, 'end') : null;
  }
  return null;
}

export function indent(id: string, delta: 1 | -1) {
  const b = getBlock(id);
  if (!b) return;
  const ids = liveBlockIds(b.pageId);
  const prev = getBlock(ids[ids.indexOf(id) - 1] ?? '');
  // Can only indent one level deeper than the block above (like Notion).
  const max = prev ? Math.min(MAX_INDENT, prev.indent + 1) : 0;
  const next = Math.max(0, Math.min(max, b.indent + delta));
  if (next !== b.indent) updateBlock(id, { indent: next });
}

/** Markdown shortcuts typed at the start of a plain text block (also listed in src/lib/shortcuts.ts – keep it current). */
const SHORTCUTS: [RegExp, BlockType, Partial<Block>?][] = [
  [/^# /, 'h1'],
  [/^## /, 'h2'],
  [/^### /, 'h3'],
  [/^[-*+] /, 'bullet'],
  [/^1[.)] /, 'numbered'],
  [/^\[ ?\] /, 'todo'],
  [/^\[x\] /i, 'todo', { checked: true }],
  [/^\(\) /, 'task'],
  [/^> /, 'quote'],
  [/^```/, 'code'],
];

/** `caret`: the caret in `text` (after the keystroke); it keeps its place once the prefix is removed. */
export function applyShortcut(id: string, oldText: string, text: string, caret?: number): FocusRequest | null {
  const b = getBlock(id);
  if (!b || b.type !== 'text') return null;
  /** Keep the typed prefix as its own undo step: ⌘Z gives back "# " as text, a second one removes it. */
  const keepTyped = () => {
    if (b.text !== text) updateBlock(id, { text });
    breakUndoStep();
  };
  if (text === '---' && oldText !== '---') {
    keepTyped();
    let next = '';
    store.transaction(() => {
      updateBlock(id, { type: 'divider', text: '' });
      next = addBlock(b.pageId, id, { type: 'text', indent: b.indent });
    });
    return focusReq(next, 0);
  }
  for (const [re, type, extra] of SHORTCUTS) {
    const m = text.match(re);
    if (m && !re.test(oldText)) {
      const rest = text.slice(m[0].length);
      keepTyped();
      updateBlock(id, { type, text: rest, ...(extra ?? {}) });
      return focusReq(id, caret === undefined ? 0 : Math.max(0, Math.min(rest.length, caret - m[0].length)));
    }
  }
  return null;
}

/**
 * Tab / Shift+Tab in a code block: insert two spaces at a caret, or indent / outdent every line the
 * selection touches (outdent removes up to two spaces or one tab). Returns the new text and selection.
 */
export function codeIndent(text: string, start: number, end: number, outdent: boolean) {
  const IND = '  ';
  if (!outdent && start === end) return { text: text.slice(0, start) + IND + text.slice(end), start: start + 2, end: start + 2 };
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  // A selection ending right after a line break doesn't include the next line.
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const nl = text.indexOf('\n', last);
  const stop = nl < 0 ? text.length : nl;
  let newStart = start;
  let delta = 0;
  const lines = text.slice(lineStart, stop).split('\n').map((line, i) => {
    if (!outdent) {
      if (i === 0) newStart = start + 2;
      delta += 2;
      return IND + line;
    }
    const n = line.startsWith('\t') ? 1 : line.startsWith('  ') ? 2 : line.startsWith(' ') ? 1 : 0;
    if (i === 0) newStart = Math.max(lineStart, start - n);
    delta -= n;
    return line.slice(n);
  });
  const newEnd = start === end ? newStart : Math.max(newStart, end + delta);
  return { text: text.slice(0, lineStart) + lines.join('\n') + text.slice(stop), start: newStart, end: newEnd };
}

export const BLOCK_OPTIONS: { type: BlockType; label: string; hint: string; keywords: string }[] = [
  { type: 'text', label: 'Text', hint: 'Plain text', keywords: 'text paragraph' },
  { type: 'h1', label: 'Heading 1', hint: '# ', keywords: 'heading title h1' },
  { type: 'h2', label: 'Heading 2', hint: '## ', keywords: 'heading h2' },
  { type: 'h3', label: 'Heading 3', hint: '### ', keywords: 'heading h3' },
  { type: 'page', label: 'Page', hint: 'Sub-page inside this page', keywords: 'page subpage' },
  { type: 'task', label: 'To-do', hint: 'Shows in To-dos, can have a due date · () ', keywords: 'to-do todo task space due date global' },
  { type: 'todo', label: 'Checkbox', hint: 'Stays on this page · [] ', keywords: 'checkbox check list' },
  { type: 'bullet', label: 'Bulleted list', hint: '- ', keywords: 'bullet list unordered' },
  { type: 'numbered', label: 'Numbered list', hint: '1. ', keywords: 'numbered list ordered' },
  { type: 'quote', label: 'Quote', hint: '> ', keywords: 'quote' },
  { type: 'code', label: 'Code', hint: '```', keywords: 'code snippet' },
  { type: 'image', label: 'Image', hint: 'Upload an image', keywords: 'image picture photo' },
  { type: 'table', label: 'Table', hint: 'Rows and columns', keywords: 'table grid rows columns' },
  { type: 'divider', label: 'Divider', hint: '---', keywords: 'divider line separator hr' },
];

export function filterOptions(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return BLOCK_OPTIONS;
  return BLOCK_OPTIONS.filter((o) => o.label.toLowerCase().includes(q) || o.keywords.includes(q));
}
