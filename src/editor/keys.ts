/**
 * Pure helpers for Enter in a block's text field (no store, no React – tested by scripts/check-keys.ts).
 *
 *  Enter               split the block at the caret (code: a new line in the block)
 *  Shift+Enter         a line break inside the block – the text stays one block (code: a new line too)
 *  ⌘/Ctrl+Enter        open the link at the caret (code: leave the block – a new block below)
 */
import type { BlockType } from '@/data/model';

export type EnterKey = { shift?: boolean; mod?: boolean; alt?: boolean };
export type EnterAction = 'split' | 'newline' | 'openLink' | 'leaveCode';

/** What Enter (with these modifiers) does in a text field of a block of this type. */
export function enterAction(type: BlockType, k: EnterKey): EnterAction {
  if (type === 'code') return k.mod ? 'leaveCode' : 'newline';
  if (k.mod && !k.shift && !k.alt) return 'openLink';
  if (k.shift && !k.mod) return 'newline';
  return 'split';
}

/**
 * Where a field's text changed from `prev` to `value`: `before` + `inserted` + `after` is `value`, and
 * `before` + (replaced text) + `after` was `prev`. `caret` (the caret after the change, if known) settles
 * ambiguous spots – a line break typed right before or after an existing one.
 */
export function textChange(prev: string, value: string, caret?: number) {
  let q = -1;
  if (caret !== undefined && caret >= 0 && caret <= value.length) {
    const tail = value.slice(caret);
    if (tail.length <= prev.length && prev.endsWith(tail)) q = tail.length;
  }
  if (q < 0) {
    q = 0;
    while (q < prev.length && q < value.length && prev[prev.length - 1 - q] === value[value.length - 1 - q]) q++;
  }
  const max = Math.min(prev.length - q, value.length - q);
  let p = 0;
  while (p < max && prev[p] === value[p]) p++;
  return { before: prev.slice(0, p), inserted: value.slice(p, value.length - q), after: prev.slice(prev.length - q) };
}

/**
 * The blocks' texts after this change if it inserted line breaks that split the block (Enter, a
 * multi-line paste), else null (the text just changes – line breaks already in it stay). Only the
 * inserted breaks split: soft line breaks (Shift+Enter) elsewhere in the block are kept.
 * `soft`: this change was Shift+Enter – its single line break stays in the block, nothing splits.
 */
export function splitOnInput(prev: string, value: string, opts: { caret?: number; soft?: boolean } = {}): string[] | null {
  const { before, inserted, after } = textChange(prev, value, opts.caret);
  if (!inserted.includes('\n') || (opts.soft && inserted === '\n')) return null;
  const parts = inserted.split('\n');
  parts[0] = before + parts[0];
  parts[parts.length - 1] += after;
  return parts;
}

/**
 * Phone: focus already moved to another block (Return split the block, a tap on another block) but the
 * keyboard still types into the old field until the new one takes over. Each change of the old field is
 * replayed in the new block's `target` text at its caret, so the keys land there, in order: typed text is
 * inserted, deleted characters are removed before the caret. Returns the new block's text and caret, or
 * null if nothing changed.
 * `bases`: what the old field may have shown before this change. Our text replaces the field's text
 * asynchronously and native ignores it while keys keep arriving, so it is either the last text it
 * reported or the text we gave it; the one that explains `value` with the smaller edit wins.
 */
export function forwardChange(bases: string[], value: string, target: string, caret: number): { text: string; at: number } | null {
  let best: { before: string; inserted: string; after: string; removed: number } | null = null;
  for (const base of bases) {
    if (base === value) continue; // the field reported a change: this was not its text
    const c = textChange(base, value);
    const removed = base.length - c.before.length - c.after.length;
    if (!best || removed + c.inserted.length < best.removed + best.inserted.length) best = { ...c, removed };
  }
  if (!best) return null;
  const at = Math.max(0, Math.min(caret, target.length));
  const start = at - Math.min(best.removed, at);
  return { text: target.slice(0, start) + best.inserted + target.slice(at), at: start + best.inserted.length };
}
