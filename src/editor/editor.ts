/**
 * Editing operations used by the block editor. They operate directly on the store
 * and return what should be focused next.
 */
import {
  addBlock, Block, BlockType, getBlock, isTextType, liveBlockIds, MAX_INDENT, removeBlock, updateBlock,
} from '@/data/model';
import { store } from '@/data/store';

export type FocusRequest = { id: string; caret: number | 'end'; n: number };

const CONTINUING: BlockType[] = ['bullet', 'numbered', 'todo', 'task'];

/** Last text selection of each block while editing ("Link…" in the block menu / toolbar uses it). */
export const lastSelection: Record<string, { start: number; end: number }> = {};

let seq = 0;
export const focusReq = (id: string, caret: number | 'end'): FocusRequest => ({ id, caret, n: ++seq });

/** Called when the text of a block contains line breaks (Enter or a multi-line paste). */
export function splitLines(id: string, value: string): FocusRequest | null {
  const b = getBlock(id);
  if (!b) return null;
  const parts = value.split('\n');
  const [first, ...rest] = parts;

  // Enter on an empty list item ends the list instead of creating another item.
  if (parts.length === 2 && first === '' && rest[0] === '' && CONTINUING.includes(b.type)) {
    if (b.indent > 0) updateBlock(id, { indent: b.indent - 1, text: '' });
    else updateBlock(id, { type: 'text', text: '' });
    return focusReq(id, 0);
  }

  const nextType: BlockType = CONTINUING.includes(b.type) ? b.type : 'text';
  let last = id;
  store.transaction(() => {
    updateBlock(id, { text: first });
    for (const line of rest) {
      last = addBlock(b.pageId, last, { type: nextType, indent: b.indent, text: line });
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

/** Markdown shortcuts typed at the start of a plain text block. */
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

export function applyShortcut(id: string, oldText: string, text: string): FocusRequest | null {
  const b = getBlock(id);
  if (!b || b.type !== 'text') return null;
  if (text === '---' && oldText !== '---') {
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
      updateBlock(id, { type, text: text.slice(m[0].length), ...(extra ?? {}) });
      return focusReq(id, 0);
    }
  }
  return null;
}

export const BLOCK_OPTIONS: { type: BlockType; label: string; hint: string; icon: string; keywords: string }[] = [
  { type: 'text', label: 'Text', hint: 'Plain text', icon: 'Aa', keywords: 'text paragraph' },
  { type: 'h1', label: 'Heading 1', hint: '# ', icon: 'H1', keywords: 'heading title h1' },
  { type: 'h2', label: 'Heading 2', hint: '## ', icon: 'H2', keywords: 'heading h2' },
  { type: 'h3', label: 'Heading 3', hint: '### ', icon: 'H3', keywords: 'heading h3' },
  { type: 'page', label: 'Page', hint: 'Sub-page inside this page', icon: '📄', keywords: 'page subpage' },
  { type: 'task', label: 'To-do', hint: 'Shows in To-dos, can have a due date · () ', icon: '◎', keywords: 'to-do todo task space due date global' },
  { type: 'todo', label: 'Checkbox', hint: 'Stays on this page · [] ', icon: '☐', keywords: 'checkbox check list' },
  { type: 'bullet', label: 'Bulleted list', hint: '- ', icon: '•', keywords: 'bullet list unordered' },
  { type: 'numbered', label: 'Numbered list', hint: '1. ', icon: '1.', keywords: 'numbered list ordered' },
  { type: 'quote', label: 'Quote', hint: '> ', icon: '❝', keywords: 'quote' },
  { type: 'code', label: 'Code', hint: '```', icon: '</>', keywords: 'code snippet' },
  { type: 'image', label: 'Image', hint: 'Upload an image', icon: '🖼', keywords: 'image picture photo' },
  { type: 'table', label: 'Table', hint: 'Rows and columns', icon: '▦', keywords: 'table grid rows columns' },
  { type: 'divider', label: 'Divider', hint: '---', icon: '—', keywords: 'divider line separator hr' },
];

export function filterOptions(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return BLOCK_OPTIONS;
  return BLOCK_OPTIONS.filter((o) => o.label.toLowerCase().includes(q) || o.keywords.includes(q));
}
