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
 *  ⌘/Ctrl+.          table menu (add / delete row or column, header row) – also the ContextMenu key
 * Paste: a spreadsheet range (TSV), a Markdown/HTML table or a table block fills cells from the
 * current one (adding rows/columns as needed); other text pastes into the cell.
 * Desktop: hover shows ＋ bars (add row / column) and a small toolbar (header row, delete row /
 * column for the active cell). Phone: long-press a cell or the toolbar's ⋯ → block menu items.
 */
import React, { memo, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TextStyle, View } from 'react-native';
import { useCell, useSliceRowIds } from 'tinybase/ui-react';
import {
  addBlock, Axis, cellKey, deleteTableAxis, getBlock, insertTableAxis, setCellText, setTableHeader,
} from '@/data/model';
import { indexes, store, TABLE_COLS, TABLE_ROWS } from '@/data/store';
import { pastedGrid } from '@/lib/cellPaste';
import { selectableText, webData } from '@/lib/desktop';
import { asUrl, wrapLink } from '@/lib/links';
import { InlineMarkdown } from '@/lib/markdown';
import { htmlToBlocks } from '@/lib/pasteHtml';
import { readBlocks } from './clipboard';
import { Theme, useTheme } from '@/ui/theme';
import { focusReq, nextTextBlock, prevTextBlock } from './editor';
import { useEditor } from './EditorContext';

type CellPos = { r: string; c: string };
type Caret = number | 'end';

const HAIR = StyleSheet.hairlineWidth;
const BAR = 18; // hover ＋ bars (desktop)

/** Last active (or hovered) cell of each table: the block menu's row/column actions apply to it. */
const lastCell: Record<string, CellPos> = {};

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
  blockId, r, c, width, header, active, caret, n, onKey, onSubmit, onPress, onLongPress, onFocusChange, onHover, onPasteGrid,
}: {
  blockId: string;
  r: string;
  c: string;
  width: number;
  header: boolean;
  active: boolean;
  caret: Caret;
  n: number;
  /** Returns true when the key was handled (default prevented). */
  onKey: (pos: CellPos, k: KeyInfo) => boolean;
  onSubmit: (pos: CellPos) => void;
  onPress: (pos: CellPos) => void;
  onLongPress: () => void;
  onFocusChange: (pos: CellPos, focused: boolean) => void;
  onHover: (pos: CellPos) => void;
  /** Fill cells from this one with a pasted grid. */
  onPasteGrid: (pos: CellPos, grid: string[][]) => void;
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
  const write = (v: string) => {
    setDraft(v);
    setSeen(v);
    setCellText(blockId, r, c, v);
  };
  const inputRef = useRef<any>(null);
  const sel = useRef({ start: 0, end: 0 });
  const textRef = useRef(text);
  const writeRef = useRef(write);
  const gridRef = useRef(onPasteGrid);
  useEffect(() => {
    textRef.current = text;
    writeRef.current = write;
    gridRef.current = onPasteGrid;
  });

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
      // Pointer events, not onHoverIn: a hovered Pressable ends its parents' hover (RNW "contain").
      {...({ onPointerEnter: () => onHover(pos) } as any)}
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
              onSelectionChange={(e) => (sel.current = e.nativeEvent.selection)}
              onKeyPress={(e: any) => {
                const ne = e.nativeEvent;
                const el = inputRef.current;
                const live = typeof el?.selectionStart === 'number' ? { start: el.selectionStart, end: el.selectionEnd } : sel.current;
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
              onBlur={() => onFocusChange(pos, false)}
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
    if ((k.key === 'k' || k.key === 'K') && k.mod) {
      editor.openLink({
        text: k.text,
        start: k.start,
        end: k.end,
        afterBlockId: id,
        apply: (value, caret) => {
          setCellText(id, r, c, value);
          go(r, c, caret);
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

  return (
    <View
      // Plain pointer events: they keep firing while the pointer is over the cells (see Cell).
      {...({ onPointerEnter: () => setHover(true), onPointerLeave: () => setHover(false) } as any)}
      style={{ marginVertical: 4 }}
    >
      {showControls && (
        <View
          style={{
            position: 'absolute',
            top: -30,
            right: 0,
            zIndex: 2,
            flexDirection: 'row',
            gap: 2,
            padding: 2,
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
      )}
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={gridW + BAR > width}>
        <View>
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
                      onKey={onKey}
                      onSubmit={onSubmit}
                      onPress={(p) => go(p.r, p.c, 'end')}
                      onLongPress={() => editor.openMenu(id)}
                      onFocusChange={onFocusChange}
                      onHover={onHover}
                      onPasteGrid={pasteGrid}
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
                <Text style={{ color: t.faint, fontSize: 14 }}>＋</Text>
              </Pressable>
            )}
          </View>
          {wide && (
            <Pressable
              accessibilityLabel="Add row"
              onPress={() => addAxis('tableRows')}
              style={({ hovered }: any) => ({
                width: gridW,
                height: BAR,
                marginTop: 2,
                borderRadius: 4,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: showControls ? 1 : 0,
                backgroundColor: hovered ? t.hover : 'transparent',
              })}
            >
              <Text style={{ color: t.faint, fontSize: 14 }}>＋</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

/** Block menu items for a table (the phone's way to add/remove rows and columns). */
export function TableMenuItems({
  blockId,
  Item,
  Label,
}: {
  blockId: string;
  Item: (p: { label: string; onPress: () => void; danger?: boolean }) => React.ReactElement;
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
      <Item label="↑  Add row above" onPress={() => addTableAxis(blockId, 'tableRows', at, true)} />
      <Item label="↓  Add row below" onPress={() => addTableAxis(blockId, 'tableRows', at, false)} />
      <Item label="←  Add column to the left" onPress={() => addTableAxis(blockId, 'tableCols', at, true)} />
      <Item label="→  Add column to the right" onPress={() => addTableAxis(blockId, 'tableCols', at, false)} />
      <Item label={header ? '▤  Turn off header row' : '▤  Turn on header row'} onPress={() => setTableHeader(blockId, !header)} />
      {rows.length > 1 && <Item label={`✕  Delete row ${ri}`} danger onPress={() => deleteTableAxisAt(blockId, 'tableRows', at)} />}
      {cols.length > 1 && <Item label={`✕  Delete column ${ci}`} danger onPress={() => deleteTableAxisAt(blockId, 'tableCols', at)} />}
    </>
  );
}
