/**
 * Table block: a grid of cells with inline Markdown (bold, italic, code, links; multi-line).
 *
 * Keyboard (web/desktop):
 *  Tab / Shift+Tab   next / previous cell (Tab in the last cell adds a row)
 *  Enter             cell below; in the last row: leave the table to the block below
 *  Shift+Enter       line break inside the cell
 *  ←/→ at text edge  previous / next cell;  ↑/↓ on the first / last line: cell above / below
 *  Esc               stop editing and select the table block
 *  ⌘/Ctrl+Alt+↑/↓    add a row above / below;  ⌘/Ctrl+Alt+←/→ add a column left / right
 *  ⌘/Ctrl+(Shift+)Enter  add a row below (above);  Alt+(Shift+)Enter  add a column right (left) –
 *                    the same without Ctrl+Alt, which Windows / Linux may take (AltGr, screen rotation)
 *  `[[` / `@`        page picker (as in blocks): ↑/↓, Enter / Tab, Esc; ⌘/Ctrl+K link dropdown
 *  ⌘/Ctrl+B · I · E · Shift+X · Shift+H  bold, italic, code, strikethrough, highlight (also the selection toolbar)
 *  ⌘/Ctrl+.          table menu (add / delete row or column, header row) – also the ContextMenu key
 * Paste: a spreadsheet range (TSV), a Markdown/HTML table or a table block fills cells from the
 * current one (adding rows/columns as needed); other text pastes into the cell.
 * Desktop: hover shows ＋ bars (add row / column) and a small toolbar (header row, delete row /
 * column for the active cell) next to the add-row bar, inside the table's own space – it never
 * covers the block above. Phone: long-press a cell or the toolbar's ⋯ → block menu items.
 */
import React, { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TextStyle, View } from 'react-native';
import { useCell, useSliceRowIds } from 'tinybase/ui-react';
import {
  addBlock, addSubpage, Axis, cellKey, deleteTableAxis, getBlock, insertTableAxis, setCellText, setTableHeader,
} from '@/data/model';
import { indexes, store, TABLE_COLS, TABLE_ROWS } from '@/data/store';
import { pastedGrid } from '@/lib/cellPaste';
import { selectableText, webData } from '@/lib/desktop';
import { asUrl, linkMarkdown, pageTrigger, wrapLink } from '@/lib/links';
import { InlineMarkdown } from '@/lib/markdown';
import { formatForKey, toggleFormat } from '@/lib/inlineFormat';
import { isApple } from '@/lib/shortcuts';
import { htmlToBlocks } from '@/lib/pasteHtml';
import { readBlocks } from './clipboard';
import { ArrowIcon, CloseIcon, HeaderRowIcon, PlusIcon } from '@/ui/icons';
import { Theme, useTheme } from '@/ui/theme';
import { FocusRequest, focusReq, nextTextBlock, prevTextBlock } from './editor';
import { useEditor } from './EditorContext';
import { useKeepVisible } from './keepVisible';
import { clearFormatTarget, type FormatAction, formatSelectionChanged, type FormatTarget, setFormatTarget } from './formatting';
import { breakUndoStep } from './undo';
import { LinkOption, linkOptions, LinkTarget, optionHref, PagePicker } from './LinkPicker';
import { WebPortal } from './WebPortal';

type CellPos = { r: string; c: string };
type Caret = number | 'end';
/** An open `[[query` / `@query` before the caret in a cell (see pageTrigger). */
type Trigger = { start: number; query: string; kind: '[[' | '@' };

const HAIR = StyleSheet.hairlineWidth;
const BAR = 18; // hover ＋ bars (desktop)
const TOOLS = 26; // strip under the grid: ＋ row bar and toolbar (desktop)

/** Last active (or hovered) cell of each table: the block menu's row/column actions apply to it. */
const lastCell: Record<string, CellPos> = {};

/** Last text selection in each table (its cell): "Link…" in the block menu / phone toolbar uses it. */
const lastSel: Record<string, CellPos & { start: number; end: number }> = {};

const cellValue = (r: string, c: string) => (store.getCell('tableCells', cellKey(r, c), 'text') as string | undefined) ?? '';

/**
 * "Link…" (block menu, ⌘/Ctrl+. in a cell, phone toolbar 🔗) for a table: links the selection of the
 * last active cell (or inserts a link at its end), like ⌘/Ctrl+K in the cell.
 */
export function tableLinkTarget(blockId: string, setFocus: (f: FocusRequest) => void): LinkTarget | null {
  const at = targetCell(blockId, tableAxisIds(blockId, 'tableRows'), tableAxisIds(blockId, 'tableCols'));
  if (!at) return null;
  const text = cellValue(at.r, at.c);
  const s = lastSel[blockId];
  const same = s && s.r === at.r && s.c === at.c;
  return {
    text,
    start: same ? Math.min(s.start, text.length) : text.length,
    end: same ? Math.min(s.end, text.length) : text.length,
    afterBlockId: blockId,
    apply: (value, caret) => {
      setCellText(blockId, at.r, at.c, value);
      lastCell[blockId] = at;
      setFocus(focusReq(blockId, caret, at));
    },
  };
}

/** The cell to go back to after the table menu (the last active one, or the cell an action added). */
export const tableCell = (blockId: string): CellPos | undefined => lastCell[blockId];

/** Insert a row / column next to `at` (before it or after it); the new cell becomes the menu's target. */
export function addTableAxis(blockId: string, axis: Axis, at: CellPos, before: boolean): CellPos {
  const list = tableAxisIds(blockId, axis);
  const ref = axis === 'tableRows' ? at.r : at.c;
  const i = list.indexOf(ref);
  const after = before ? (i > 0 ? list[i - 1] : null) : ref;
  const id = insertTableAxis(blockId, axis, after);
  const cell = axis === 'tableRows' ? { r: id, c: at.c } : { r: at.r, c: id };
  lastCell[blockId] = cell;
  return cell;
}

/** Delete the row / column of `at`; the menu's target moves to the neighbouring one. */
export function deleteTableAxisAt(blockId: string, axis: Axis, at: CellPos) {
  const list = tableAxisIds(blockId, axis);
  const victim = axis === 'tableRows' ? at.r : at.c;
  const i = list.indexOf(victim);
  if (!deleteTableAxis(blockId, axis, victim)) return;
  const next = list[i + 1] ?? list[i - 1];
  lastCell[blockId] = axis === 'tableRows' ? { r: next, c: at.c } : { r: at.r, c: next };
}

function tableAxisIds(blockId: string, axis: Axis): string[] {
  return indexes.getSliceRowIds(axis === 'tableRows' ? TABLE_ROWS : TABLE_COLS, blockId);
}

function targetCell(blockId: string, rows: string[], cols: string[]): CellPos | null {
  const last = lastCell[blockId];
  if (last && rows.includes(last.r) && cols.includes(last.c)) return last;
  if (!rows.length || !cols.length) return null;
  return { r: rows[rows.length - 1], c: cols[cols.length - 1] };
}

function hasFocus(el: any): boolean {
  if (!el) return false;
  if (typeof el.isFocused === 'function') return el.isFocused();
  return typeof document !== 'undefined' && document.activeElement === el;
}

function setCaret(input: any, pos: number) {
  if (!input) return;
  if (typeof input.setSelectionRange === 'function') input.setSelectionRange(pos, pos);
  else input.setSelection?.(pos, pos);
}

const cellText = (header: boolean, t: Theme): TextStyle => ({
  color: t.text,
  fontSize: 15,
  lineHeight: 22,
  fontWeight: header ? '600' : '400',
});

type KeyInfo = { key: string; shift: boolean; mod: boolean; alt?: boolean; start: number; end: number; text: string };

const Cell = memo(function Cell({
  blockId, r, c, width, header, active, caret, n, tableRef, onKey, onSubmit, onPress, onLongPress, onFocusChange, onHover, onPasteGrid, onTrigger,
}: {
  blockId: string;
  r: string;
  c: string;
  width: number;
  header: boolean;
  active: boolean;
  caret: Caret;
  n: number;
  /** The table's view (phone: shown with the edited cell, above the keyboard). */
  tableRef: React.RefObject<any>;
  /** Returns true when the key was handled (default prevented). */
  onKey: (pos: CellPos, k: KeyInfo) => boolean;
  onSubmit: (pos: CellPos) => void;
  onPress: (pos: CellPos) => void;
  onLongPress: () => void;
  onFocusChange: (pos: CellPos, focused: boolean) => void;
  onHover: (pos: CellPos) => void;
  /** Fill cells from this one with a pasted grid. */
  onPasteGrid: (pos: CellPos, grid: string[][]) => void;
  /** The page-link trigger before the caret changed (only reported on change: no re-render per key). */
  onTrigger: (pos: CellPos, trigger: Trigger | null) => void;
}) {
  const t = useTheme();
  const stored = (useCell('tableCells', cellKey(r, c), 'text') as string | undefined) ?? '';
  // The focused input edits a local draft so keystrokes never wait for a store round-trip;
  // changes from elsewhere (another device) arrive via the store and replace it.
  const [draft, setDraft] = useState(stored);
  const [seen, setSeen] = useState(stored);
  if (stored !== seen) {
    setSeen(stored);
    setDraft(stored);
  }
  const text = active ? draft : stored;
  const inputRef = useRef<any>(null);
  // Phone: the cell being edited stays above the keyboard – with its table, as far as there is room.
  const cellRef = useRef<any>(null);
  useKeepVisible(cellRef, active, tableRef);
  const sel = useRef({ start: 0, end: 0 });
  const textRef = useRef(text);
  const gridRef = useRef(onPasteGrid);
  const triggerRef = useRef(onTrigger);
  const trigKey = useRef('');
  /** Report the `[[` / `@` trigger before `caret` in `v` when it changed. */
  const track = (v: string, caret: number) => {
    const tr = v.includes('[[') || v.includes('@') ? pageTrigger(v, Math.min(caret, v.length)) : null;
    const key = tr ? `${tr.start}:${tr.query}` : '';
    if (key === trigKey.current) return;
    trigKey.current = key;
    triggerRef.current({ r, c }, tr);
  };
  const write = (v: string) => {
    setDraft(v);
    setSeen(v);
    setCellText(blockId, r, c, v);
    // Web: the caret after this change; native: onSelectionChange follows and corrects it.
    const el = inputRef.current;
    track(v, typeof el?.selectionStart === 'number' ? el.selectionStart : v.length);
  };
  const writeRef = useRef(write);

  /** Text and selection of the field (web: live). */
  const liveSelection = () => {
    const el = inputRef.current;
    const web = Platform.OS === 'web' && typeof el?.selectionStart === 'number';
    return {
      text: web && typeof el.value === 'string' ? (el.value as string) : textRef.current,
      start: web ? (el.selectionStart as number) : sel.current.start,
      end: web ? (el.selectionEnd as number) : sel.current.end,
    };
  };
  /** Selection to restore once the field shows the formatted text. */
  const pendingSel = useRef<{ start: number; end: number } | null>(null);
  useLayoutEffect(() => {
    const p = pendingSel.current;
    const el = inputRef.current;
    if (!p || !el) return;
    pendingSel.current = null;
    if (typeof el.setSelectionRange === 'function') el.setSelectionRange(p.start, p.end);
    else el.setSelection?.(p.start, p.end);
    sel.current = p;
    lastSel[blockId] = { r, c, ...p };
  });
  /** Bold / italic / … on the selection (one undo step); Link… is ⌘/Ctrl+K's dropdown. */
  const runFormat = (action: FormatAction) => {
    const s = liveSelection();
    if (action === 'link') {
      onKey({ r, c }, { key: 'k', shift: false, mod: true, alt: false, start: s.start, end: s.end, text: s.text });
      return;
    }
    const res = toggleFormat(s.text, s.start, s.end, action);
    if (res.text === s.text) return; // only spaces selected
    pendingSel.current = { start: res.start, end: res.end };
    breakUndoStep();
    write(res.text);
    formatSelectionChanged();
  };
  const runFormatRef = useRef(runFormat);
  const liveSelectionRef = useRef(liveSelection);
  useLayoutEffect(() => {
    runFormatRef.current = runFormat;
    liveSelectionRef.current = liveSelection;
  });
  useEffect(() => {
    if (!active) return;
    const target: FormatTarget = {
      element: () => (Platform.OS === 'web' ? inputRef.current : null),
      selection: () => liveSelectionRef.current(),
      run: (a) => runFormatRef.current(a),
    };
    setFormatTarget(target);
    return () => clearFormatTarget(target);
  }, [active]);

  useEffect(() => {
    textRef.current = text;
    writeRef.current = write;
    gridRef.current = onPasteGrid;
    triggerRef.current = onTrigger;
  });
  // A picked link (or any outside change) replaces the text: forget the old trigger.
  useEffect(() => {
    if (!active) trigKey.current = '';
  }, [active]);

  // Web: a URL pasted over selected text links that text; a table / spreadsheet range fills cells.
  useEffect(() => {
    const el = inputRef.current;
    if (!active || Platform.OS !== 'web' || !el?.addEventListener) return;
    const onPaste = (e: ClipboardEvent) => {
      const dt = e.clipboardData;
      if (!dt) return;
      const plain = dt.getData('text/plain') ?? '';
      const href = asUrl(plain);
      const a = el.selectionStart ?? 0;
      const b = el.selectionEnd ?? 0;
      if (href && b > a) {
        e.preventDefault();
        const r = wrapLink(el.value, a, b, href);
        writeRef.current(r.text);
        setTimeout(() => setCaret(el, r.caret), 0);
        return;
      }
      const own = readBlocks(dt);
      const html = dt.getData('text/html');
      const grid =
        own?.length === 1 && own[0].type === 'table' && own[0].rows
          ? own[0].rows
          : own
            ? null
            : pastedGrid(plain, html ? htmlToBlocks(html) : null);
      if (!grid || (grid.length === 1 && grid[0].length <= 1)) return;
      e.preventDefault();
      e.stopPropagation();
      gridRef.current({ r, c }, grid);
    };
    el.addEventListener('paste', onPaste);
    return () => el.removeEventListener('paste', onPaste);
  }, [active, r, c]);

  useEffect(() => {
    if (!active) return;
    const len = textRef.current.length;
    const pos = caret === 'end' ? len : Math.min(caret, len);
    const tryFocus = (retry: boolean) => {
      const el = inputRef.current;
      if (!el) return;
      if (retry && hasFocus(el)) return;
      el.focus();
      setCaret(el, pos);
      sel.current = { start: pos, end: pos };
    };
    tryFocus(false);
    const h = setTimeout(() => tryFocus(true), 30);
    return () => clearTimeout(h);
  }, [active, n, caret]);

  const style = cellText(header, t);
  const pos = { r, c };

  return (
    <Pressable
      ref={cellRef}
      // Pointer events, not onHoverIn: a hovered Pressable ends its parents' hover (RNW "contain").
      {...({ onPointerEnter: () => onHover(pos) } as any)}
      {...webData({ tablecell: '' })}
      style={{
        width,
        borderRightWidth: HAIR,
        borderBottomWidth: HAIR,
        borderColor: t.border,
        backgroundColor: header ? t.sidebar : 'transparent',
      } as any}
      // The whole cell (not just its text) is the tap target.
      onPress={active ? undefined : () => onPress(pos)}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityLabel={active ? undefined : 'Table cell'}
    >
      <View
        style={[
          { paddingHorizontal: 8, paddingVertical: 6, flexGrow: 1 },
          // The cell being edited: a visible ring (the text field itself draws none).
          active && Platform.OS === 'web' ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: t.accent, outlineOffset: -2 } as any) : null,
        ]}
      >
        {active ? (
          <View>
            <Text style={[style, { opacity: 0 }]}>{(text || ' ') + (text.endsWith('\n') ? ' ' : '')}</Text>
            <TextInput
              ref={inputRef}
              autoFocus
              value={text}
              onChangeText={write}
              onSelectionChange={(e) => {
                const s = e.nativeEvent.selection;
                sel.current = s;
                lastSel[blockId] = { r, c, start: s.start, end: s.end };
                formatSelectionChanged();
                const el = inputRef.current;
                track(typeof el?.value === 'string' ? el.value : textRef.current, s.end);
              }}
              onKeyPress={(e: any) => {
                const ne = e.nativeEvent;
                const el = inputRef.current;
                const live = typeof el?.selectionStart === 'number' ? { start: el.selectionStart, end: el.selectionEnd } : sel.current;
                const fmt = formatForKey(ne, isApple);
                if (fmt) {
                  e.preventDefault?.();
                  return runFormat(fmt);
                }
                const handled = onKey(pos, {
                  key: ne.key,
                  shift: !!ne.shiftKey,
                  mod: !!(ne.metaKey || ne.ctrlKey),
                  alt: !!ne.altKey,
                  start: live.start,
                  end: live.end,
                  text: draft,
                });
                if (handled) e.preventDefault?.();
              }}
              onFocus={() => onFocusChange(pos, true)}
              onBlur={() => {
                // Remember the selection for "Link…" in the block menu (the web field keeps it).
                const el = inputRef.current;
                if (typeof el?.selectionStart === 'number') lastSel[blockId] = { r, c, start: el.selectionStart, end: el.selectionEnd };
                onFocusChange(pos, false);
              }}
              multiline
              scrollEnabled={false}
              submitBehavior={Platform.OS !== 'web' ? 'submit' : 'newline'}
              onSubmitEditing={Platform.OS !== 'web' ? () => onSubmit(pos) : undefined}
              style={[
                style,
                { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, padding: 0, margin: 0, textAlignVertical: 'top', includeFontPadding: false },
                Platform.OS === 'web' ? ({ outlineStyle: 'none', resize: 'none', overflow: 'hidden' } as any) : null,
              ]}
            />
          </View>
        ) : (
          <View {...webData(selectableText)}>
            {text ? <InlineMarkdown text={text} theme={t} style={style} /> : <Text style={style}> </Text>}
          </View>
        )}
      </View>
    </Pressable>
  );
});

let seq = 0;

function ToolButton({ label, onPress, a11y, on, t }: { label: string; onPress: () => void; a11y: string; on?: boolean; t: Theme }) {
  return (
    <Pressable
      accessibilityLabel={a11y}
      onPress={onPress}
      style={({ hovered }: any) => ({
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 4,
        backgroundColor: on ? t.accentSoft : hovered ? t.hover : 'transparent',
      })}
    >
      <Text style={{ color: on ? t.accent : t.muted, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

export function TableBlock({ id, width }: { id: string; width: number }) {
  const t = useTheme();
  const editor = useEditor();
  const rows = useSliceRowIds(TABLE_ROWS, id, indexes);
  const cols = useSliceRowIds(TABLE_COLS, id, indexes);
  const header = !!useCell('blocks', id, 'tableHeader');
  const focus = editor.focus;
  const focused = focus?.id === id;
  /** Cell picked inside the table, valid while the editor focus request `focusN` is current. */
  const [picked, setPicked] = useState<(CellPos & { caret: Caret; n: number; focusN: number }) | null>(null);
  const [hover, setHover] = useState(false);
  const inputFocused = useRef(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Page picker: the trigger in the active cell, the highlighted option, a dismissed (Esc) trigger. */
  const [trig, setTrig] = useState<(CellPos & Trigger) | null>(null);
  const [pickIndex, setPickIndex] = useState(0);
  const [dismissed, setDismissed] = useState('');
  /** Where the picker goes: the table (web: measured) and the horizontal scroll (native). */
  const rootRef = useRef<any>(null);
  const scrollX = useRef(0);

  // The active cell: the one picked in the table, else (focus came from a neighbour block via ↑/↓)
  // the first cell or, coming from below, the last row's first cell. If its row/column was removed
  // (here or on another device), the nearest remaining one.
  let active: (CellPos & { caret: Caret; n: number }) | null = null;
  if (focused && focus && rows.length && cols.length) {
    const fromBelow = focus.caret === 'end';
    const base = picked && picked.focusN === focus.n
      ? picked
      : focus.cell
        ? { ...focus.cell, caret: focus.caret, n: -focus.n }
        : { r: fromBelow ? rows[rows.length - 1] : rows[0], c: cols[0], caret: fromBelow ? ('end' as const) : 0, n: -focus.n };
    active = {
      ...base,
      r: rows.includes(base.r) ? base.r : rows[rows.length - 1],
      c: cols.includes(base.c) ? base.c : cols[cols.length - 1],
    };
  }

  useEffect(() => () => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
  }, []);

  const trigOn = trig && active && trig.r === active.r && trig.c === active.c ? trig : null;
  const trigId = trigOn ? `${trigOn.r}:${trigOn.c}:${trigOn.start}` : '';
  const pickOptions: LinkOption[] = trigOn && trigId !== dismissed ? linkOptions(trigOn.query, { create: true }) : [];
  // As in blocks: `@` closes when nothing matches and a space was typed (just an "@" in a sentence).
  const pickerOpen =
    !!trigOn && trigId !== dismissed &&
    (trigOn.kind === '[[' || pickOptions.some((o) => o.kind === 'page') || !trigOn.query.includes(' '));

  // Web: the fixed picker follows the cell when the page scrolls or the window resizes.
  const [, reposition] = useState(0);
  useEffect(() => {
    if (!pickerOpen || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const on = () => reposition((n) => n + 1);
    window.addEventListener('scroll', on, true);
    window.addEventListener('resize', on);
    return () => {
      window.removeEventListener('scroll', on, true);
      window.removeEventListener('resize', on);
    };
  }, [pickerOpen]);

  const onTrigger = (pos: CellPos, tr: Trigger | null) => {
    setTrig(tr ? { ...pos, ...tr } : null);
    setPickIndex(0);
  };

  /** Replace the trigger text in the cell with a link to the chosen page ("New page": a sub-page here). */
  function pickPage(o: LinkOption | undefined) {
    if (!trigOn || !o) return;
    const { r, c, start } = trigOn;
    const cur = cellValue(r, c);
    const end = Math.min(start + trigOn.kind.length + trigOn.query.length, cur.length);
    if (trigOn.kind === '@' && o.kind === 'new') {
      // As in blocks: `@Name` for a new page creates the page (below the table); the name stays as text.
      const b = getBlock(id);
      if (!b) return;
      addSubpage(b.pageId, id, o.title);
      setCellText(id, r, c, cur.slice(0, start) + o.title + cur.slice(end));
      setTrig(null);
      go(r, c, start + o.title.length);
      return;
    }
    const link = optionHref(o, id);
    if (!link) return;
    const md = linkMarkdown(link.label, link.href);
    const tail = cur.slice(end);
    const sep = tail.startsWith(' ') ? '' : ' ';
    setCellText(id, r, c, cur.slice(0, start) + md + sep + tail);
    setTrig(null);
    go(r, c, start + md.length + sep.length);
  }

  function go(r: string, c: string, caret: Caret) {
    lastCell[id] = { r, c };
    if (focused && focus) return setPicked({ r, c, caret, n: ++seq, focusN: focus.n });
    const req = focusReq(id, 0);
    setPicked({ r, c, caret, n: ++seq, focusN: req.n });
    editor.setFocus(req);
  }

  function leave(dir: 'up' | 'down') {
    if (dir === 'up') {
      const p = prevTextBlock(id);
      if (p) editor.setFocus(focusReq(p, 'end'));
      return;
    }
    const b = getBlock(id);
    if (!b) return;
    const next = nextTextBlock(id) ?? addBlock(b.pageId, id, { indent: b.indent });
    editor.setFocus(focusReq(next, 0));
  }

  // Keys are listed for users in src/lib/shortcuts.ts (Settings → Keyboard shortcuts) – keep it current.
  function onKey({ r, c }: CellPos, k: KeyInfo): boolean {
    const rs = rows;
    const cs = cols;
    const ri = rs.indexOf(r);
    const ci = cs.indexOf(c);
    const lastR = rs.length - 1;
    const lastC = cs.length - 1;
    const collapsed = k.start === k.end;
    if (pickerOpen && trigOn && trigOn.r === r && trigOn.c === c && !k.mod && !k.alt) {
      const n = Math.max(1, pickOptions.length);
      if (k.key === 'ArrowDown' || k.key === 'ArrowUp') {
        setPickIndex((i) => (i + (k.key === 'ArrowDown' ? 1 : n - 1)) % n);
        return true;
      }
      if (k.key === 'Escape') {
        setDismissed(trigId);
        return true;
      }
      if ((k.key === 'Enter' || k.key === 'Tab') && !k.shift) {
        pickPage(pickOptions[pickIndex]);
        return true;
      }
    }
    if ((k.key === 'k' || k.key === 'K') && k.mod) {
      editor.openLink({
        text: k.text,
        start: k.start,
        end: k.end,
        afterBlockId: id,
        apply: (value, caret) => {
          setCellText(id, r, c, value);
          // A fresh focus request: by now the table has lost the editor focus to the link field
          // (`go` from this render would only update a stale one).
          lastCell[id] = { r, c };
          editor.setFocus(focusReq(id, caret, { r, c }));
        },
      });
      return true;
    }
    // ⌘/Ctrl+Alt+arrows: add a row above / below, a column left / right (and edit its cell).
    if (k.mod && k.alt && !k.shift && k.key.startsWith('Arrow')) {
      const axis: Axis = k.key === 'ArrowUp' || k.key === 'ArrowDown' ? 'tableRows' : 'tableCols';
      const cell = addTableAxis(id, axis, { r, c }, k.key === 'ArrowUp' || k.key === 'ArrowLeft');
      go(cell.r, cell.c, 0);
      return true;
    }
    // Without Ctrl+Alt (AltGr / screen rotation on Windows and Linux): ⌘/Ctrl+Enter adds a row below,
    // ⌘/Ctrl+Shift+Enter above; Alt+Enter a column to the right, Alt+Shift+Enter to the left.
    if (k.key === 'Enter' && k.mod !== !!k.alt) {
      const cell = addTableAxis(id, k.mod ? 'tableRows' : 'tableCols', { r, c }, k.shift);
      go(cell.r, cell.c, 0);
      return true;
    }
    // Other modified arrows (⌘/Ctrl+Shift+↑/↓ moves the block; word / line jumps) aren't cell moves.
    if (k.key.startsWith('Arrow') && (k.mod || k.alt)) return false;
    switch (k.key) {
      case 'Tab':
        if (k.shift) {
          if (ci > 0) go(r, cs[ci - 1], 'end');
          else if (ri > 0) go(rs[ri - 1], cs[lastC], 'end');
        } else if (ci < lastC) go(r, cs[ci + 1], 'end');
        else if (ri < lastR) go(rs[ri + 1], cs[0], 'end');
        else go(insertTableAxis(id, 'tableRows', r), cs[0], 0);
        return true;
      case 'Enter':
        if (k.shift) return false; // line break inside the cell
        if (ri < lastR) go(rs[ri + 1], c, 'end');
        else leave('down');
        return true;
      case 'ArrowUp':
        if (!collapsed || k.text.slice(0, k.start).includes('\n')) return false;
        if (ri > 0) go(rs[ri - 1], c, 'end');
        else leave('up');
        return true;
      case 'ArrowDown':
        if (!collapsed || k.text.slice(k.end).includes('\n')) return false;
        if (ri < lastR) go(rs[ri + 1], c, 0);
        else leave('down');
        return true;
      case 'ArrowLeft':
        if (!collapsed || k.start !== 0 || k.shift) return false;
        if (ci > 0) go(r, cs[ci - 1], 'end');
        else if (ri > 0) go(rs[ri - 1], cs[lastC], 'end');
        else leave('up');
        return true;
      case 'ArrowRight':
        if (!collapsed || k.end !== k.text.length || k.shift) return false;
        if (ci < lastC) go(r, cs[ci + 1], 0);
        else if (ri < lastR) go(rs[ri + 1], cs[0], 0);
        else leave('down');
        return true;
      case 'Escape':
        if (typeof document !== 'undefined') (document.activeElement as HTMLElement | null)?.blur?.();
        editor.selectEditingBlock(id);
        return true;
    }
    return false;
  }

  /** Pasted grid → cells from `pos` rightwards/downwards, adding rows and columns as needed. */
  function pasteGrid(pos: CellPos, grid: string[][]) {
    const rs = [...rows];
    const cs = [...cols];
    const ri = Math.max(0, rs.indexOf(pos.r));
    const ci = Math.max(0, cs.indexOf(pos.c));
    const width = Math.max(...grid.map((g) => g.length));
    store.transaction(() => {
      while (rs.length < ri + grid.length) rs.push(insertTableAxis(id, 'tableRows', rs[rs.length - 1]));
      while (cs.length < ci + width) cs.push(insertTableAxis(id, 'tableCols', cs[cs.length - 1]));
      grid.forEach((row, i) => row.forEach((v, j) => setCellText(id, rs[ri + i], cs[ci + j], v)));
    });
    const lastR = rs[ri + grid.length - 1];
    const lastC = cs[ci + (grid[grid.length - 1].length || 1) - 1];
    go(lastR, lastC, 'end');
  }

  // Native Return: move down like Enter.
  const onSubmit = (pos: CellPos) => onKey(pos, { key: 'Enter', shift: false, mod: false, start: 0, end: 0, text: '' });

  const onFocusChange = (pos: CellPos, on: boolean) => {
    inputFocused.current = on;
    if (on) {
      lastCell[id] = pos;
      return;
    }
    if (blurTimer.current) clearTimeout(blurTimer.current);
    blurTimer.current = setTimeout(() => {
      if (editor.getFocusId() === id && !inputFocused.current) editor.setFocus(null);
    }, 150);
  };

  const onHover = (pos: CellPos) => {
    if (!focused) lastCell[id] = pos;
  };

  const addAxis = (axis: Axis) => {
    const at = active ?? targetCell(id, rows, cols);
    if (axis === 'tableRows') {
      const r = insertTableAxis(id, axis, undefined);
      go(r, at?.c ?? cols[0], 0);
    } else {
      const c = insertTableAxis(id, axis, undefined);
      go(at?.r ?? rows[0], c, 0);
    }
  };

  const delAxis = (axis: Axis) => {
    const at = active ?? targetCell(id, rows, cols);
    if (!at) return;
    const list = axis === 'tableRows' ? rows : cols;
    const victim = axis === 'tableRows' ? at.r : at.c;
    const i = list.indexOf(victim);
    if (!deleteTableAxis(id, axis, victim)) return;
    const next = list[i + 1] ?? list[i - 1];
    const cell = axis === 'tableRows' ? { r: next, c: at.c } : { r: at.r, c: next };
    lastCell[id] = cell;
    if (focused) go(cell.r, cell.c, 'end');
  };

  const wide = editor.isWide;
  const minCol = wide ? 120 : 100;
  const n = Math.max(1, cols.length);
  const colW = Math.max(minCol, Math.floor((width - (wide ? BAR : 0) - HAIR) / n));
  const gridW = colW * cols.length + HAIR;
  const showControls = wide && (hover || focused);

  if (!rows.length || !cols.length) {
    // Rows/columns not here yet (e.g. still syncing) or emptied elsewhere.
    return (
      <Pressable
        onPress={() => {
          const r = rows[0] ?? insertTableAxis(id, 'tableRows');
          const c = cols[0] ?? insertTableAxis(id, 'tableCols');
          go(r, c, 0);
        }}
        onLongPress={() => editor.openMenu(id)}
        style={{ borderWidth: HAIR, borderColor: t.border, borderRadius: 4, padding: 10 }}
      >
        <Text style={{ color: t.muted, fontSize: 14 }}>Empty table – tap to add a cell</Text>
      </Pressable>
    );
  }

  // The picker opens under the active cell (clamped to the table's width; the grid may be scrolled).
  // Web: fixed over the page in a portal – inside the block it would sit under the blocks below.
  let picker: React.ReactNode = null;
  if (pickerOpen && trigOn) {
    const pickW = Math.min(360, width);
    const list = <PagePicker options={pickOptions} active={pickIndex} onPick={pickPage} onHover={setPickIndex} />;
    const root = rootRef.current as HTMLElement | null;
    const cellEl = Platform.OS === 'web' && typeof document !== 'undefined'
      ? (document.activeElement as HTMLElement | null)?.closest?.('[data-tablecell]')
      : null;
    if (Platform.OS === 'web') {
      if (root?.getBoundingClientRect && cellEl && root.contains(cellEl)) {
        const a = root.getBoundingClientRect();
        const b = cellEl.getBoundingClientRect();
        const left = Math.max(a.left, Math.min(b.left, a.left + width - pickW));
        // Not enough room below and more above: open upwards.
        const up = window.innerHeight - b.bottom < 240 && b.top > window.innerHeight - b.bottom;
        picker = (
          <WebPortal>
            <View
              // A click in the list must not blur the cell (that would end editing before the pick).
              {...({ onMouseDown: (e: any) => e.preventDefault() } as any)}
              style={{
                position: 'fixed',
                left,
                width: pickW,
                zIndex: 1000,
                ...(up ? { bottom: window.innerHeight - b.top + 4 } : { top: b.bottom }),
              } as any}
            >
              {list}
            </View>
          </WebPortal>
        );
      }
    } else {
      const left = Math.max(0, Math.min(cols.indexOf(trigOn.c) * colW - scrollX.current, width - pickW));
      picker = <View style={{ marginLeft: left, width: pickW }}>{list}</View>;
    }
  }

  const toolbar = showControls && (
    <View
      style={{
        flexDirection: 'row',
        gap: 2,
        padding: 1,
        marginLeft: 6,
        backgroundColor: t.card,
        borderWidth: HAIR,
        borderColor: t.border,
        borderRadius: 6,
      }}
    >
      <ToolButton t={t} label="Header row" a11y="Toggle header row" on={header} onPress={() => setTableHeader(id, !header)} />
      <ToolButton t={t} label="Delete row" a11y="Delete row" onPress={() => delAxis('tableRows')} />
      <ToolButton t={t} label="Delete column" a11y="Delete column" onPress={() => delAxis('tableCols')} />
    </View>
  );

  return (
    <View
      ref={rootRef}
      // Plain pointer events: they keep firing while the pointer is over the cells (see Cell).
      {...({ onPointerEnter: () => setHover(true), onPointerLeave: () => setHover(false) } as any)}
      style={{ marginVertical: 4 }}
    >
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={gridW + BAR > width}
        onScroll={(e) => (scrollX.current = e.nativeEvent.contentOffset.x)}
        scrollEventThrottle={32}
      >
        <View style={{ flexDirection: 'row' }}>
          <View style={{ borderTopWidth: HAIR, borderLeftWidth: HAIR, borderColor: t.border }}>
            {rows.map((r, ri) => (
              <View key={r} style={{ flexDirection: 'row' }}>
                {cols.map((c) => (
                  <Cell
                    key={c}
                    blockId={id}
                    r={r}
                    c={c}
                    width={colW}
                    header={header && ri === 0}
                    active={active?.r === r && active?.c === c}
                    caret={active?.caret ?? 0}
                    n={active?.r === r && active?.c === c ? active.n : 0}
                    tableRef={rootRef}
                    onKey={onKey}
                    onSubmit={onSubmit}
                    onPress={(p) => go(p.r, p.c, 'end')}
                    onLongPress={() => editor.openMenu(id)}
                    onFocusChange={onFocusChange}
                    onHover={onHover}
                    onPasteGrid={pasteGrid}
                    onTrigger={onTrigger}
                  />
                ))}
              </View>
            ))}
          </View>
          {wide && (
            <Pressable
              accessibilityLabel="Add column"
              onPress={() => addAxis('tableCols')}
              style={({ hovered }: any) => ({
                width: BAR,
                marginLeft: 2,
                borderRadius: 4,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: showControls ? 1 : 0,
                backgroundColor: hovered ? t.hover : 'transparent',
              })}
            >
              <PlusIcon size={12} color={t.faint} />
            </Pressable>
          )}
        </View>
      </ScrollView>
      {wide && (
        // Desktop: the ＋ row bar and the toolbar share one strip under the grid (always reserved, so
        // hovering doesn't shift the page, and nothing overlaps the blocks around the table).
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2, height: TOOLS, width: Math.min(width, gridW + BAR + 2) }}>
          <Pressable
            accessibilityLabel="Add row"
            onPress={() => addAxis('tableRows')}
            style={({ hovered }: any) => ({
              flex: 1,
              alignSelf: 'stretch',
              borderRadius: 4,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: showControls ? 1 : 0,
              backgroundColor: hovered ? t.hover : 'transparent',
            })}
          >
            <PlusIcon size={12} color={t.faint} />
          </Pressable>
          {toolbar}
        </View>
      )}
      {picker}
    </View>
  );
}

const RowAbove = (p: { size?: number; color: string }) => <ArrowIcon dir="up" {...p} />;
const RowBelow = (p: { size?: number; color: string }) => <ArrowIcon dir="down" {...p} />;
const ColLeft = (p: { size?: number; color: string }) => <ArrowIcon dir="left" {...p} />;
const ColRight = (p: { size?: number; color: string }) => <ArrowIcon dir="right" {...p} />;

/** Block menu items for a table (the phone's way to add/remove rows and columns). */
export function TableMenuItems({
  blockId,
  Item,
  Label,
}: {
  blockId: string;
  Item: (p: { label: string; icon?: (p: { size?: number; color: string }) => React.ReactElement; onPress: () => void; danger?: boolean }) => React.ReactElement;
  Label: (p: { children: string }) => React.ReactElement;
}) {
  const rows = useSliceRowIds(TABLE_ROWS, blockId, indexes);
  const cols = useSliceRowIds(TABLE_COLS, blockId, indexes);
  const header = !!useCell('blocks', blockId, 'tableHeader');
  const at = targetCell(blockId, rows, cols);
  if (!at) return null;
  const ri = rows.indexOf(at.r) + 1;
  const ci = cols.indexOf(at.c) + 1;
  return (
    <>
      <Label>{`Table · row ${ri}, column ${ci}`}</Label>
      <Item icon={RowAbove} label="Add row above" onPress={() => addTableAxis(blockId, 'tableRows', at, true)} />
      <Item icon={RowBelow} label="Add row below" onPress={() => addTableAxis(blockId, 'tableRows', at, false)} />
      <Item icon={ColLeft} label="Add column to the left" onPress={() => addTableAxis(blockId, 'tableCols', at, true)} />
      <Item icon={ColRight} label="Add column to the right" onPress={() => addTableAxis(blockId, 'tableCols', at, false)} />
      <Item icon={HeaderRowIcon} label={header ? 'Turn off header row' : 'Turn on header row'} onPress={() => setTableHeader(blockId, !header)} />
      {rows.length > 1 && <Item icon={CloseIcon} label={`Delete row ${ri}`} danger onPress={() => deleteTableAxisAt(blockId, 'tableRows', at)} />}
      {cols.length > 1 && <Item icon={CloseIcon} label={`Delete column ${ci}`} danger onPress={() => deleteTableAxisAt(blockId, 'tableCols', at)} />}
    </>
  );
}
