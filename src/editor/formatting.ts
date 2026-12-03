/**
 * The text field the format controls act on: the focused block's text or table cell registers itself
 * while it is being edited (not code blocks or the page title). The selection toolbar (web/desktop,
 * SelectionToolbar.web.tsx) and the phone toolbar's format buttons (PageEditor) read its selection and
 * call `run`; the field applies the change (toggleFormat, one undo step) and keeps the selection on
 * the formatted words.
 */
import { useSyncExternalStore } from 'react';
import { activeFormats, type FormatKind, type TextSelection } from '@/lib/inlineFormat';

export type FormatAction = FormatKind | 'link';

/** The format buttons (both toolbars), with their keys (listed in src/lib/shortcuts.ts too). */
export const FORMAT_BUTTONS: { action: FormatAction; name: string; keys: string[] }[] = [
  { action: 'bold', name: 'Bold', keys: ['Mod', 'B'] },
  { action: 'italic', name: 'Italic', keys: ['Mod', 'I'] },
  { action: 'strike', name: 'Strikethrough', keys: ['Mod', 'Shift', 'X'] },
  { action: 'code', name: 'Inline code', keys: ['Mod', 'E'] },
  { action: 'highlight', name: 'Highlight', keys: ['Mod', 'Shift', 'H'] },
  { action: 'link', name: 'Link…', keys: ['Mod', 'K'] },
];

export type FormatTarget = {
  /** The web text field (textarea), to position the toolbar at its selection. */
  element: () => HTMLTextAreaElement | null;
  /** Current text and selection (live on web). */
  selection: () => TextSelection;
  run: (action: FormatAction) => void;
};

let current: FormatTarget | null = null;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  for (const l of listeners) l();
};

export function setFormatTarget(t: FormatTarget) {
  current = t;
  changed();
}

export function clearFormatTarget(t: FormatTarget) {
  if (current !== t) return;
  current = null;
  changed();
}

export const formatTarget = () => current;

/** The registered field's selection or text changed (phone toolbar shows / updates its buttons). */
export const formatSelectionChanged = changed;

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

/**
 * The phone toolbar's view: null without a non-empty selection, else the formats that apply to it.
 * (Re-computed only when the field reports a change.)
 */
export function useFormatSelection(): { active: FormatKind[] } | null {
  const key = useSyncExternalStore(subscribe, snapshot, snapshot);
  return key === '' ? null : { active: key === '-' ? [] : (key.split(',') as FormatKind[]) };
}

let cache = { version: -1, key: '' };
function snapshot(): string {
  if (cache.version === version) return cache.key;
  const s = current?.selection();
  const key = !s || s.start === s.end || !s.text.slice(Math.min(s.start, s.end), Math.max(s.start, s.end)).trim()
    ? ''
    : activeFormats(s.text, s.start, s.end).join(',') || '-';
  cache = { version, key };
  return key;
}
