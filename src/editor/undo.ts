/**
 * Undo / redo of LOCAL edits (one stack for the whole app, shared by every text field).
 *
 * Every cell this device writes is recorded as its old/new value. What a transaction wrote locally is
 * told apart by the cell's HLC stamp (public MergeableStore API): local writes carry this session's
 * client id (src/data/store.ts), while changes merged in from elsewhere – the startup load, another tab
 * via the persister, sync – keep the stamp of whoever wrote them. Those are never recorded, and undo
 * never overwrites them: a cell that changed since the step was recorded is skipped.
 *
 * Steps: typing in one field coalesces per word (and breaks after a short pause); transactions in
 * the same tick (e.g. an update followed by an insert) form one step.
 */
import { getHlcFunctions, type CellOrUndefined as Cell } from 'tinybase';
import { store, STORE_UNIQUE_ID, undoSkip } from '@/data/store';

type Change = { t: string; r: string; c: string; old: Cell; new: Cell };
type Typing = { key: string; mode: 'ins' | 'del'; space: boolean };
type Entry = { changes: Map<string, Change>; at: number; typing: Typing | null; focus?: string };

/** Where the caret should go after an undo/redo. */
export type UndoTarget =
  | { kind: 'block'; id: string; caret: number | 'end' }
  | { kind: 'title'; pageId: string; caret: number };

const MAX_STEPS = 300;
const PAUSE_MS = 1000;
const undoStack: Entry[] = [];
const redoStack: Entry[] = [];
let applying = false;
let started = false;
let sameTick = false;
/** After an undo/redo the next edit always starts a new step. */
let barrier = false;
let focusSource: () => string | undefined = () => undefined;

/** The editor reports the focused block, so undoing a structural change can return the caret there. */
export function setUndoFocusSource(f: () => string | undefined) {
  focusSource = f;
}

const TEXT_CELLS: Record<string, string> = { blocks: 'text', tableCells: 'text', pages: 'title' };

function diff(a: string, b: string) {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { p, removed: a.slice(p, a.length - s), inserted: b.slice(p, b.length - s) };
}

/** A single typed character or a single deleted one in one field, else null. */
function typingOf(changes: Map<string, Change>): Typing | null {
  let row: string | null = null;
  let text: Change | null = null;
  for (const ch of changes.values()) {
    const key = `${ch.t}/${ch.r}`;
    if (row && row !== key) return null;
    row = key;
    if (ch.c === TEXT_CELLS[ch.t]) text = ch;
    else if (ch.c !== 'updatedAt') return null;
  }
  if (!row || !text) return null;
  const d = diff(String(text.old ?? ''), String(text.new ?? ''));
  if (d.inserted.length === 1 && !d.removed) return { key: row, mode: 'ins', space: /\s/.test(d.inserted) };
  if (d.removed.length === 1 && !d.inserted) return { key: row, mode: 'del', space: false };
  return null;
}

function mergeInto(e: Entry, changes: Map<string, Change>) {
  for (const [k, ch] of changes) {
    const prev = e.changes.get(k);
    if (!prev) e.changes.set(k, { ...ch });
    else prev.new = ch.new;
  }
}

function record(changes: Map<string, Change>) {
  const now = Date.now();
  redoStack.length = 0;
  const typing = typingOf(changes);
  const last = undoStack[undoStack.length - 1];
  const wasSameTick = sameTick;
  sameTick = true;
  Promise.resolve().then(() => (sameTick = false));
  if (last && !barrier) {
    if (wasSameTick) {
      mergeInto(last, changes);
      last.typing = null;
      last.at = now;
      return;
    }
    const lt = last.typing;
    // A word ends after its trailing space: the next letter starts a new step.
    if (typing && lt && lt.key === typing.key && lt.mode === typing.mode && now - last.at < PAUSE_MS && !(lt.space && !typing.space)) {
      mergeInto(last, changes);
      last.typing = typing;
      last.at = now;
      return;
    }
  }
  barrier = false;
  undoStack.push({ changes, at: now, typing, focus: focusSource() });
  if (undoStack.length > MAX_STEPS) undoStack.shift();
}

const [, , , decodeHlc, , , getClientId] = getHlcFunctions(STORE_UNIQUE_ID);
const OWN_CLIENT = getClientId();

/** Table/row/cell ids whose stamp in this transaction was made here (not merged in). */
function localCells(): Set<string> {
  const out = new Set<string>();
  const [[tables]] = store.getTransactionMergeableChanges();
  for (const [t, [rows]] of Object.entries(tables ?? {})) {
    for (const [r, [cells]] of Object.entries(rows ?? {})) {
      for (const [c, [, hlc]] of Object.entries(cells ?? {})) {
        if (hlc && decodeHlc(hlc)[2] === OWN_CLIENT) out.add(`${t}\u0000${r}\u0000${c}`);
      }
    }
  }
  return out;
}

/** Start a new step with the next change (e.g. after keeping the text typed before a Markdown shortcut). */
export function breakUndoStep() {
  barrier = true;
  sameTick = false;
}

/** Start recording (idempotent). Call once the app's data is loaded, so loading/seeding isn't undoable. */
export function startUndo() {
  if (started) return;
  started = true;
  // A withoutUndo() before recording started (the startup repair) had no listener to clear its flag.
  undoSkip.next = false;
  store.addDidFinishTransactionListener(() => {
    if (undoSkip.next) {
      undoSkip.next = false;
      return;
    }
    if (applying) return;
    const log = store.getTransactionLog();
    if (!log[0]) return;
    let local: Set<string> | null = null;
    const changes = new Map<string, Change>();
    for (const [t, rows] of Object.entries(log[2])) {
      for (const [r, cells] of Object.entries(rows)) {
        for (const [c, [o, n]] of Object.entries(cells)) {
          if (o === n) continue;
          const key = `${t}\u0000${r}\u0000${c}`;
          local ??= localCells();
          if (local.has(key)) changes.set(key, { t, r, c, old: o, new: n });
        }
      }
    }
    if (changes.size) record(changes);
  });
}

function apply(e: Entry, dir: 'undo' | 'redo') {
  applying = true;
  try {
    store.transaction(() => {
      for (const ch of e.changes.values()) {
        const [from, to] = dir === 'undo' ? [ch.new, ch.old] : [ch.old, ch.new];
        // Changed since (another device, or a step we skipped)? Leave it alone.
        if (store.getCell(ch.t, ch.r, ch.c) !== from) continue;
        if (to === undefined) store.delCell(ch.t, ch.r, ch.c, true);
        else store.setCell(ch.t, ch.r, ch.c, to);
      }
    });
  } finally {
    applying = false;
  }
  barrier = true;
  sameTick = false;
}

function targetOf(e: Entry, dir: 'undo' | 'redo'): UndoTarget | null {
  const live = (id: string) => store.hasRow('blocks', id) && !store.getCell('blocks', id, 'trashedAt');
  for (const ch of e.changes.values()) {
    if (ch.c !== TEXT_CELLS[ch.t]) continue;
    const [from, to] = dir === 'undo' ? [ch.new, ch.old] : [ch.old, ch.new];
    const d = diff(String(from ?? ''), String(to ?? ''));
    const caret = d.p + d.inserted.length;
    if (ch.t === 'blocks' && live(ch.r)) return { kind: 'block', id: ch.r, caret };
    if (ch.t === 'pages' && store.hasRow('pages', ch.r)) return { kind: 'title', pageId: ch.r, caret };
    if (ch.t === 'tableCells') {
      const blockId = String(store.getCell('tableCells', ch.r, 'blockId') ?? '');
      if (blockId && live(blockId)) return { kind: 'block', id: blockId, caret: 0 };
    }
  }
  // Structural step: back to where the caret was (undo), or onto a block it created (redo).
  if (dir === 'undo' && e.focus && live(e.focus)) return { kind: 'block', id: e.focus, caret: 'end' };
  let any: string | null = null;
  for (const ch of e.changes.values()) {
    if (ch.t !== 'blocks' || !live(ch.r)) continue;
    if (dir === 'redo' && ch.c === 'pageId' && ch.old === undefined) return { kind: 'block', id: ch.r, caret: 'end' };
    any ??= ch.r;
  }
  if (any) return { kind: 'block', id: any, caret: 'end' };
  if (e.focus && live(e.focus)) return { kind: 'block', id: e.focus, caret: 'end' };
  return null;
}

export function undo(): UndoTarget | null | false {
  const e = undoStack.pop();
  if (!e) return false;
  apply(e, 'undo');
  redoStack.push(e);
  return targetOf(e, 'undo');
}

export function redo(): UndoTarget | null | false {
  const e = redoStack.pop();
  if (!e) return false;
  apply(e, 'redo');
  undoStack.push(e);
  return targetOf(e, 'redo');
}
