import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Keyboard, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useCell, useSliceRowIds, useTable } from 'tinybase/ui-react';
import {
  addBlock, backlinks, canMovePage, getPage, insertPageLinkBlock, isPageAlive, moveBlocksToPage, movePage, pagePath, blockGroup, clipBlocks, expandSelection, getBlock, isTextType, liveBlockIds, moveGroup, pasteClipBlocks, setPageTitle,
  trashBlocks, updateBlock,
} from '@/data/model';
import { readBlocks, readForeignBlocks, writeBlocks } from './clipboard';
import { MovePrompt, SelectionBar } from './Selection';
import { LIVE_BLOCKS, indexes } from '@/data/store';
import { setHistoryMenuHandler } from '@/lib/desktop';
import { BlockTypeIcon, CheckboxIcon, CodeIcon, GripIcon, IndentIcon, ItalicIcon, LinkIcon, MoreIcon, OutdentIcon, PageIcon, RedoIcon, ReturnIcon, TaskIcon, UndoIcon, useIconScale } from '@/ui/icons';
import { type PageLinkDropTarget, setPageLinkDropTarget, sidebarDropTarget } from '@/ui/pageTreeDrag';
import { useShell } from '@/ui/shell';
import { usePageSpaceTextColor } from '@/ui/spaceColors';
import { blockDropAt } from '@/lib/blockDrop';
import { mono, useTheme } from '@/ui/theme';
import { BlockMenu } from './BlockMenu';
import { BlockRow, INDENT } from './BlockRow';
import { FocusRequest, focusReq, indent, lastSelection, moveBlocksBy } from './editor';
import { afterModalsClose, tabbables, tabFrom } from './focus';
import { keptView, setKeepVisibleRunner } from './keepVisible';
import { KeyboardRoom } from './KeyboardRoom';
import { createFloatStore, FloatingLayer, FloatProvider } from './Floating';
import { tableCell, tableLinkTarget } from './TableBlock';
import { EditorApi, EditorContext } from './EditorContext';
import { LinkPrompt, LinkTarget } from './LinkPicker';
import { FORMAT_BUTTONS, type FormatAction, formatTarget, useFormatSelection } from './formatting';
import { SelectionToolbar } from './SelectionToolbar';
import { redo, setUndoFocusSource, startUndo, undo } from './undo';

const MAX_WIDTH = 720;

/** Where keyboard focus goes when the block menu closes: the caret, the selection or a focused block. */
type Restore =
  | { kind: 'edit'; id: string; caret: number }
  | { kind: 'select'; ids: string[] }
  | { kind: 'el'; id: string; el: HTMLElement };

export function PageEditor({ pageId, focusBlockId, focusTitle }: { pageId: string; focusBlockId?: string; focusTitle?: boolean }) {
  const t = useTheme();
  const { isWide } = useShell();
  const blockIds = useSliceRowIds(LIVE_BLOCKS, pageId, indexes);
  const blocks = useTable('blocks');
  const title = (useCell('pages', pageId, 'title') as string | undefined) ?? '';
  const [focus, setFocusState] = useState<FocusRequest | null>(null);
  const focusRef = useRef<FocusRequest | null>(null);
  // Block menu: the blocks it acts on, and where keyboard focus goes back to when it closes
  // (null: opened by pointer – focus stays as it was).
  const [menu, setMenu] = useState<{ ids: string[]; restore: Restore | null; order: string[] } | null>(null);
  // "Move to…" for the selection: its dropdown is open (under the last selected block).
  const [moving, setMoving] = useState(false);
  /** Bumped by the dropdown's "New sub-page here": the selection bar asks for the name. */
  const [nameRequest, setNameRequest] = useState(0);
  // Kept after closing: the menu must close the way it opened (see BlockMenu's `instant`).
  const [menuInstant, setMenuInstant] = useState(false);
  const setMenuFor = (id: string | null) => {
    setMenuInstant(false);
    setMenu(id ? { ids: [id], restore: null, order: [] } : null);
  };
  const [linkTarget, setLinkTarget] = useState<LinkTarget | null>(null);
  const [width, setWidth] = useState(0);
  const titleRef = useRef<any>(null);
  const titleBoxRef = useRef<any>(null);
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const insets = useSafeAreaInsets();

  // ---- multi-select ----
  const [selected, setSelected] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [toast, setToast] = useState('');
  const selectedRef = useRef<string[]>([]);
  useLayoutEffect(() => {
    selectedRef.current = selected;
  });
  const anchor = useRef<string | null>(null);
  /** The moving end of the selection (keyboard Shift+↑/↓ extends from anchor to head). */
  const head = useRef<string | null>(null);
  const mods = useRef({ shift: false, meta: false });
  // Declared before the handlers and effects below that read them.
  const rowViews = useRef<Record<string, any>>({});
  const blockIdsRef = useRef<string[]>([]);

  // Update the ref right away so key/mouse handlers in the same event see the new selection.
  const commitSelection = (ids: string[]) => {
    selectedRef.current = ids;
    setSelected(ids);
    if (!ids.length) setMoving(false);
  };

  const selectBlock = (id: string, how: 'only' | 'toggle' | 'range') => {
    const cur = selectedRef.current;
    head.current = id;
    if (how === 'only') {
      anchor.current = id;
      return commitSelection([id]);
    }
    if (how === 'toggle') {
      anchor.current = id;
      return commitSelection(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
    }
    const ids = blockIdsRef.current;
    const a = ids.indexOf(anchor.current ?? id);
    const b = ids.indexOf(id);
    if (a < 0 || b < 0) return commitSelection([id]);
    commitSelection(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
  };

  /** Leave editing and select the block that was being edited (Esc while typing). */
  const selectEditingBlock = (id: string) => {
    setFocus(null);
    selectBlock(id, 'only');
  };

  /**
   * Shift/Cmd-click on a block's text or handle. Starting from an edited block: Shift selects the range
   * from that block to the clicked one; ⌘/Ctrl selects only the clicked block (the edited one stays out).
   */
  const modifierClick = (id: string, how: 'toggle' | 'range') => {
    const editing = focusRef.current?.id;
    if (editing) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      setFocus(null);
      if (how === 'range' && !selectedRef.current.length && editing !== id) selectBlock(editing, 'only');
    }
    if (how === 'range') selectBlock(id, selectedRef.current.length ? 'range' : 'only');
    else selectBlock(id, 'toggle');
  };

  /** ↑/↓ moves the selection, Shift+↑/↓ extends it. */
  const moveSelection = (dir: 1 | -1, extend: boolean) => {
    const ids = blockIdsRef.current;
    const cur = selectedRef.current;
    const from = head.current && ids.includes(head.current) ? head.current : cur[dir > 0 ? cur.length - 1 : 0];
    const i = ids.indexOf(from);
    if (i < 0) return;
    const next = ids[Math.max(0, Math.min(ids.length - 1, i + dir))];
    if (!extend) return selectBlock(next, 'only');
    if (!anchor.current || !ids.includes(anchor.current)) anchor.current = from;
    selectBlock(next, 'range');
  };

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = (message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3000);
  };

  const clearSelection = (message?: string) => {
    commitSelection([]);
    setSelecting(false);
    anchor.current = null;
    head.current = null;
    if (message) notify(message);
  };

  /** Select a set of blocks (marquee, pasted blocks): anchor = first, head = last in page order. */
  const selectIds = (ids: string[]) => {
    // Store order: freshly pasted blocks aren't in the rendered list yet.
    const sorted = ids.filter((id) => getBlock(id)).sort((a, b) => getBlock(a)!.order - getBlock(b)!.order);
    anchor.current = sorted[0] ?? null;
    head.current = sorted[sorted.length - 1] ?? null;
    commitSelection(sorted);
  };

  const handleTap = (id: string) => {
    if (mods.current.shift) return modifierClick(id, 'range');
    if (mods.current.meta) return modifierClick(id, 'toggle');
    setMenuFor(id);
  };

  // Latest closures for the window listeners below (registered once).
  const live = useRef({
    clearSelection, modifierClick, moveSelection, notify, selectIds,
    setFocus: (_f: FocusRequest | null) => {},
    history: (_dir: 'undo' | 'redo') => {},
    keyboardMenu: (): boolean => false,
    keyboardMove: (_dir: -1 | 1): boolean => false,
    focusRowStop: (_id: string) => {},
    neighbour: (_ids: string[], _order?: string[]): string | null => null,
  });

  // Web/desktop keyboard + mouse selection (listed for users in src/lib/shortcuts.ts – keep it current):
  //  - Shift/Cmd-click a block (text or handle) selects; Esc while typing selects the edited block
  //  - with a selection: ↑/↓ move it, Shift+↑/↓ extend it, Enter edits, Backspace/Delete → Trash, Esc clears
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    // The ⌘K link dropdown counts too: its field keeps its own keys (undo, Esc, ⌘.).
    const modalOpen = () => !!document.querySelector('[aria-modal="true"], [data-linkmenu]');
    const typing = () => {
      const a = document.activeElement as HTMLElement | null;
      if (a === catcher.current) return false;
      return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
    };
    /** Undo/redo here (not the field's own history): the editor, its title and the selection catcher. */
    const ownsHistory = () => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || a === document.body || a === catcher.current || scrollNode()?.contains(a)) return true;
      return !(a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
    };
    // ⌘/Ctrl+Z undo, Shift+⌘/Ctrl+Z or Ctrl+Y redo – one history for all blocks and fields
    // (capture phase: before the field's own undo, and before handlers that stop the event).
    // The desktop menu's accelerator and the key can both arrive for one press: act on the first only.
    let keyAt = 0;
    let menuAt = 0;
    const onHistoryKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!(e.metaKey || e.ctrlKey) || e.altKey || !(k === 'z' || (k === 'y' && e.ctrlKey && !e.metaKey))) return;
      if (e.defaultPrevented || modalOpen() || !ownsHistory()) return;
      e.preventDefault();
      e.stopPropagation();
      if (Date.now() - menuAt < 250) return;
      keyAt = Date.now();
      live.current.history(k === 'y' || e.shiftKey ? 'redo' : 'undo');
    };
    // Desktop Edit → Undo / Redo (also its ⌘Z when the page didn't take the key): our history, or
    // the native undo of a field outside the editor (dialogs, search).
    const releaseMenu = setHistoryMenuHandler((dir) => {
      if (Date.now() - keyAt < 250) return;
      menuAt = Date.now();
      if (modalOpen() || !ownsHistory()) document.execCommand(dir);
      else live.current.history(dir);
    });
    const inEditor = () => {
      const a = document.activeElement as HTMLElement | null;
      return !!a && (a === catcher.current || !!scrollNode()?.contains(a));
    };
    // The ContextMenu key / Shift+F10 also fire a contextmenu event: not the browser's menu then.
    let menuKeyAt = 0;
    const onContextMenu = (e: MouseEvent) => {
      if (Date.now() - menuKeyAt < 800) e.preventDefault();
    };
    // Block shortcuts (capture phase: react-native-web's text fields stop their key events bubbling).
    const onShortcutKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || modalOpen()) return;
      const mod = e.metaKey || e.ctrlKey;
      // ⌘/Ctrl+. · ContextMenu · Shift+F10: block menu for the selection / edited / focused block.
      const menuKey =
        (mod && !e.altKey && !e.shiftKey && e.key === '.') || e.key === 'ContextMenu' || (e.shiftKey && !mod && !e.altKey && e.key === 'F10');
      if (menuKey && inEditor()) {
        if (live.current.keyboardMenu()) {
          e.preventDefault();
          e.stopPropagation();
          menuKeyAt = Date.now();
        }
        return;
      }
      // ⌘/Ctrl+Shift+↑/↓ or Alt+Shift+↑/↓: move the selection / edited / focused block.
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.shiftKey && (mod || e.altKey) && inEditor()) {
        if (live.current.keyboardMove(e.key === 'ArrowUp' ? -1 : 1)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };
    const onKey = (e: KeyboardEvent) => {
      mods.current = { shift: e.shiftKey, meta: e.metaKey || e.ctrlKey };
      if (e.type !== 'keydown' || e.defaultPrevented) return;
      // An open menu/picker (RNW Modal, closes itself on keyup) takes this Esc; the next one clears.
      if (modalOpen()) return;
      const mod = e.metaKey || e.ctrlKey;
      const sel = selectedRef.current;
      if (!sel.length) return;
      if (e.key === 'Escape') {
        // Back to the block's own tab stop, so Tab carries on from there.
        const at = head.current && sel.includes(head.current) ? head.current : sel[sel.length - 1];
        live.current.clearSelection();
        if (!typing()) live.current.focusRowStop(at);
        return;
      }
      if (typing()) return;
      if (e.key === 'Tab' && !mod && !e.altKey) {
        // Leave the selection like any focused block: to the next / previous tab stop around it.
        const ids = blockIdsRef.current.filter((id) => sel.includes(id));
        const from = rowViews.current[e.shiftKey ? ids[0] : ids[ids.length - 1]] as HTMLElement | undefined;
        const next = from ? tabFrom(from, e.shiftKey, catcher.current) : null;
        e.preventDefault();
        live.current.clearSelection();
        if (next) next.focus();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        live.current.moveSelection(e.key === 'ArrowDown' ? 1 : -1, e.shiftKey);
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.altKey && !mod && sel.length === 1 && getBlock(sel[0])?.type === 'image') {
        // Alt+←/→: a selected image gets narrower / wider (steps of 10%).
        e.preventDefault();
        const b = getBlock(sel[0])!;
        const w = Math.round((b.imageWidth ?? 1) * 10) / 10 + (e.key === 'ArrowRight' ? 0.1 : -0.1);
        updateBlock(sel[0], { imageWidth: Math.max(0.2, Math.min(1, Math.round(w * 10) / 10)) });
        live.current.notify(`Image width ${Math.round(Math.max(0.2, Math.min(1, w)) * 100)}%`);
      } else if (e.key === 'Enter' && !mod) {
        e.preventDefault();
        const target = head.current ?? sel[sel.length - 1];
        const b = getBlock(target);
        if (b && (isTextType(b.type) || b.type === 'table')) {
          live.current.clearSelection();
          live.current.setFocus(focusReq(target, 'end')); // a table edits a cell
        } else if (b?.type === 'page' && b.childPageId) {
          live.current.clearSelection();
          router.push(`/page/${b.childPageId}` as any);
        } // image / divider: stays selected (⌘/Ctrl+. for its menu)
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        const n = expandSelection(sel).length;
        const next = live.current.neighbour(sel);
        trashBlocks(sel);
        live.current.clearSelection(`Moved ${n} block${n === 1 ? '' : 's'} to the Trash.`);
        if (next) live.current.selectIds([next]); // keyboard focus stays on the page
      }
    };

    // Cmd/Ctrl+C / X / V with blocks selected (not while typing in a field): whole blocks.
    const plural = (n: number) => `${n} block${n === 1 ? '' : 's'}`;
    const onCopy = (e: ClipboardEvent) => {
      const sel = selectedRef.current;
      if (!sel.length || typing() || modalOpen() || !e.clipboardData) return;
      e.preventDefault();
      const items = clipBlocks(sel);
      writeBlocks(e.clipboardData, items);
      const pages = items.filter((b) => b.type === 'page').length;
      if (e.type === 'cut') {
        const next = live.current.neighbour(sel);
        trashBlocks(sel);
        live.current.clearSelection(
          `Cut ${plural(items.length)} to the Trash – paste with ⌘/Ctrl+V` + (pages ? ' (sub-pages move along)' : '') + '.',
        );
        if (next) live.current.selectIds([next]); // keyboard focus stays on the page
      } else {
        live.current.notify(`Copied ${plural(items.length)}` + (pages ? ' – sub-pages paste as links' : '') + '.');
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      const sel = selectedRef.current;
      if (!sel.length || typing() || modalOpen() || !e.clipboardData) return;
      const items = readBlocks(e.clipboardData) ?? readForeignBlocks(e.clipboardData);
      if (!items?.length) return;
      e.preventDefault();
      const group = expandSelection(sel);
      const target = getBlock(group[group.length - 1]);
      if (!target) return;
      const r = pasteClipBlocks(target.pageId, group[group.length - 1], items, getBlock(group[0])?.indent ?? 0);
      live.current.selectIds(r.ids);
      if (r.nested) live.current.notify('A page can’t be pasted into itself or one of its sub-pages – it stays in the Trash.');
      else if (r.asTitles) live.current.notify(`Pasted ${plural(r.ids.length)}; ${r.asTitles} sub-page${r.asTitles === 1 ? '' : 's'} as links.`);
    };

    // Marquee: press in the empty area around the blocks (mouse only) and drag to select the
    // blocks the rectangle crosses. Shift adds to the selection.
    let marq: { x0: number; y0: number; cx: number; cy: number; base: string[]; active: boolean; timer: ReturnType<typeof setInterval> | null } | null = null;
    const scrollNode = (): HTMLElement | null => scrollRef.current?.getScrollableNode?.() ?? null;
    const marqueeUpdate = () => {
      const node = scrollNode();
      if (!marq || !node) return;
      const r = node.getBoundingClientRect();
      // Auto-scroll near the top/bottom edge.
      const EDGE = 40;
      if (marq.cy < r.top + EDGE) node.scrollTop -= Math.ceil((r.top + EDGE - marq.cy) / 3);
      else if (marq.cy > r.bottom - EDGE) node.scrollTop += Math.ceil((marq.cy - (r.bottom - EDGE)) / 3);
      const x = marq.cx - r.left + node.scrollLeft;
      const y = Math.max(0, marq.cy - r.top + node.scrollTop);
      const box = { left: Math.min(marq.x0, x), top: Math.min(marq.y0, y), right: Math.max(marq.x0, x), bottom: Math.max(marq.y0, y) };
      setMarquee({ left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top });
      const hits = blockIdsRef.current.filter((id) => {
        const el = rowViews.current[id] as HTMLElement | undefined;
        if (!el?.getBoundingClientRect) return false;
        const b = el.getBoundingClientRect();
        const top = b.top - r.top + node.scrollTop;
        const left = b.left - r.left + node.scrollLeft;
        return top < box.bottom && top + b.height > box.top && left < box.right && left + b.width > box.left;
      });
      const next = [...new Set([...marq.base, ...hits])];
      const cur = selectedRef.current;
      if (next.length !== cur.length || next.some((id) => !cur.includes(id))) live.current.selectIds(next);
    };
    const bodySelectable = (on: boolean) => (document.body.style.userSelect = on ? '' : 'none');
    // While a marquee is drawn the page content ignores the pointer: nothing under it gets
    // hover affordances, grabs the move (drag / resize handles) or the release (buttons, links).
    let inert: HTMLElement | null = null;
    const contentInert = (on: boolean) => {
      if (inert) inert.style.pointerEvents = '';
      inert = on ? ((scrollNode()?.firstElementChild as HTMLElement | null) ?? null) : null;
      if (inert) inert.style.pointerEvents = 'none';
    };
    const marqueeEnd = () => {
      if (marq?.timer) clearInterval(marq.timer);
      marq = null;
      setMarquee(null);
      bodySelectable(true);
      contentInert(false);
    };
    const marqueeStart = (e: PointerEvent): boolean => {
      const node = scrollNode();
      const el = e.target as Element | null;
      if (!node || !el?.closest || !node.contains(el) || e.metaKey || e.ctrlKey) return false;
      // The empty hover gutter beside a block counts as empty space.
      if ((rowAt(el) && !el.matches('[data-gutter]')) || titleBoxRef.current?.contains?.(el) || el.closest('input, textarea, a, [contenteditable="true"], [data-floatmenu]')) return false;
      const r = node.getBoundingClientRect();
      marq = {
        x0: e.clientX - r.left + node.scrollLeft,
        y0: e.clientY - r.top + node.scrollTop,
        cx: e.clientX,
        cy: e.clientY,
        base: e.shiftKey ? selectedRef.current : [],
        active: false,
        timer: null,
      };
      return true;
    };
    const onMove = (e: PointerEvent) => {
      if (!marq) return;
      if (!(e.buttons & 1)) return marqueeEnd();
      marq.cx = e.clientX;
      marq.cy = e.clientY;
      if (!marq.active) {
        const node = scrollNode();
        const r = node?.getBoundingClientRect();
        if (!r || Math.hypot(e.clientX - r.left + node!.scrollLeft - marq.x0, e.clientY - r.top + node!.scrollTop - marq.y0) < 5) return;
        marq.active = true;
        (document.activeElement as HTMLElement | null)?.blur?.();
        live.current.setFocus(null);
        bodySelectable(false);
        contentInert(true);
        marq.timer = setInterval(marqueeUpdate, 32);
      }
      window.getSelection()?.removeAllRanges();
      marqueeUpdate();
    };

    // A modifier click on a block's text: select instead of placing the caret. The whole
    // press (pointerdown … click) is swallowed so the block doesn't also start editing.
    let swallow = false;
    // After a marquee drag only the click is swallowed: its mousedown reached react-native-web's
    // responder system, so the mouseup must too, or RNW keeps thinking the button is held and
    // the next hover over a drag handle or image resize handle starts a drag (#7).
    let swallowClick = false;
    const rowAt = (target: EventTarget | null) => {
      const el = target as Element | null;
      if (!el?.closest) return null;
      return Object.keys(rowViews.current).find((b) => (rowViews.current[b] as any)?.contains?.(el)) ?? null;
    };
    const onDown = (e: MouseEvent) => {
      mods.current = { shift: e.shiftKey, meta: e.metaKey || e.ctrlKey };
      if (e.type === 'mousedown' && swallow) return void (e.preventDefault(), e.stopPropagation());
      if (e.type !== 'pointerdown') return;
      swallow = false;
      swallowClick = false;
      if (e.button === 0 && (e as PointerEvent).pointerType === 'mouse' && !modalOpen() && marqueeStart(e as PointerEvent)) return;
      if (e.button !== 0 || !(e.shiftKey || e.metaKey || e.ctrlKey) || modalOpen()) return;
      const el = e.target as Element;
      // The drag handle and buttons (＋, checkboxes) keep their own behaviour.
      if (el.closest?.('[aria-label="Drag to move block"], [aria-label="Add block below"], [role="button"], [role="checkbox"]')) return;
      const id = rowAt(el);
      if (!id) return;
      // Shift-click inside the block being edited extends the text selection as usual.
      if (e.shiftKey && focusRef.current?.id === id && !selectedRef.current.length) return;
      e.preventDefault();
      e.stopPropagation();
      swallow = true;
      live.current.modifierClick(id, e.shiftKey ? 'range' : 'toggle');
    };
    /** Keyboard focus into the clipboard catcher, so ⌘/Ctrl+C/X/V fire in WebKit too. */
    const focusCatcher = () => {
      const ta = catcher.current;
      if (!ta || !selectedRef.current.length) return;
      ta.focus({ preventScroll: true });
      ta.select();
    };
    const onUp = (e: MouseEvent) => {
      if (e.type === 'pointerup' && marq) {
        const dragged = marq.active;
        marqueeEnd();
        // The press ends here, so the click that follows doesn't add a block or start editing.
        if (dragged) {
          swallowClick = true;
          setTimeout(focusCatcher, 0);
        } else if (selectedRef.current.length && !e.shiftKey) live.current.clearSelection();
      }
      if (swallowClick && e.type === 'click') {
        swallowClick = false;
        e.preventDefault();
        e.stopPropagation();
        focusCatcher();
        return;
      }
      if (!swallow) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === 'click') swallow = false;
    };
    // While blocks are selected, focus sits in this hidden field with some text selected, so
    // every browser (Safari/WKWebView included) fires copy/cut/paste for Cmd/Ctrl+C/X/V.
    const ta = document.createElement('textarea');
    ta.setAttribute('aria-hidden', 'true');
    ta.tabIndex = -1;
    ta.value = ' ';
    Object.assign(ta.style, { position: 'fixed', left: '-9999px', top: '0', width: '1px', height: '1px', opacity: '0' });
    ta.addEventListener('input', () => {
      ta.value = ' ';
      ta.select();
    });
    document.body.appendChild(ta);
    catcher.current = ta;

    // Edit menu → Undo/Redo (desktop app, Safari) arrives as a history input on the focused field.
    const onBeforeInput = (e: InputEvent) => {
      if ((e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') || modalOpen() || !ownsHistory()) return;
      e.preventDefault();
      live.current.history(e.inputType === 'historyUndo' ? 'undo' : 'redo');
    };

    window.addEventListener('keydown', onHistoryKey, true);
    window.addEventListener('keydown', onShortcutKey, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('contextmenu', onContextMenu, true);
    document.addEventListener('beforeinput', onBeforeInput, true);
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', onPaste);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('mousedown', onDown, true);
    for (const t of ['pointerup', 'mouseup', 'click'] as const) window.addEventListener(t, onUp, true);
    return () => {
      releaseMenu();
      window.removeEventListener('keydown', onHistoryKey, true);
      window.removeEventListener('keydown', onShortcutKey, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('contextmenu', onContextMenu, true);
      document.removeEventListener('beforeinput', onBeforeInput, true);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCopy);
      document.removeEventListener('paste', onPaste);
      window.removeEventListener('pointermove', onMove);
      marqueeEnd();
      ta.remove();
      catcher.current = null;
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('mousedown', onDown, true);
      for (const t of ['pointerup', 'mouseup', 'click'] as const) window.removeEventListener(t, onUp, true);
    };
  }, []);

  // Keep keyboard focus in the clipboard catcher while blocks are selected (web/desktop).
  const catcher = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const ta = catcher.current;
    // Touch devices: focusing a field would open the on-screen keyboard.
    if (!ta || window.matchMedia?.('(hover: none)').matches) return;
    const a = document.activeElement as HTMLElement | null;
    const busy = !!a && a !== ta && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
    if (selected.length && !busy) {
      ta.focus({ preventScroll: true });
      ta.select();
    } else if (!selected.length && a === ta) ta.blur();
  }, [selected]);

  // ---- drag & drop ----
  const [reorderMode, setReorderMode] = useState(false);
  const [dragGroup, setDragGroup] = useState<string[] | null>(null);
  const [dropLineY, setDropLineY] = useState<number | null>(null);
  // Block positions (relative to the rows container), measured fresh when a drag starts:
  // on web, onLayout only fires on size changes, so cached positions go stale after edits/moves.
  const layouts = useRef<Record<string, { y: number; h: number }>>({});
  const drag = useRef<{
    group: string[];
    rowsTop0: number; // window y of the rows container when the drag started (NaN until measured)
    scroll0: number;
    grabOffset: number; // pointer y minus the dragged block's top, at grab time
    beforeId: string | null | undefined;
    /** Dropping into a page instead: a sub-page block on this page, or a page row of the sidebar tree. */
    into: { blockId?: string; pageId: string } | null;
    /** Pages the dragged blocks may go into (cached per drag). */
    accepts: (pageId: string) => boolean;
  } | null>(null);
  const [dropBox, setDropBox] = useState<{ y: number; h: number } | null>(null);
  const [ghost, setGhost] = useState<{ id: string; top: number; count: number } | null>(null);
  const scrollRef = useRef<any>(null);
  const rowsRef = useRef<any>(null);
  const scrollY = useRef(0);
  const contentH = useRef(0);
  const viewport = useRef({ top: 0, height: 0, left: 0, width: 0 });
  /** The dropdowns floating over the page (./Floating): the `/` menu, pickers, ⌘K, Move to…, languages. */
  const [floating] = useState(createFloatStore);
  useLayoutEffect(() => floating.attach(() => scrollRef.current, () => viewport.current), [floating]);
  const pointer = useRef({ pageY: 0, pageX: NaN });
  /** Auto-scroll of the running drag: where it started, and which edges may scroll already. */
  const edges = useRef({ startY: 0, top: false, bottom: false, holdUntil: 0 });
  const autoScroll = useRef<{ timer: ReturnType<typeof setInterval> | null; speed: number }>({ timer: null, speed: 0 });

  const setFocus = (f: FocusRequest | null) => {
    focusRef.current = f;
    setFocusState(f);
    if (f && selectedRef.current.length && !selecting) setSelected([]);
  };
  /** Undo/redo, then put the caret where the change happened. */
  const runHistory = (dir: 'undo' | 'redo') => {
    const r = dir === 'undo' ? undo() : redo();
    if (r === false) return notify(dir === 'undo' ? 'Nothing to undo.' : 'Nothing to redo.');
    if (!r) return;
    if (r.kind === 'title') {
      if (r.pageId !== pageId) return router.push(`/page/${r.pageId}` as any);
      setFocus(null);
      const el = titleRef.current;
      el?.focus();
      if (typeof el?.setSelectionRange === 'function') el.setSelectionRange(r.caret, r.caret);
      else el?.setSelection?.(r.caret, r.caret);
      return;
    }
    const b = getBlock(r.id);
    if (!b) return;
    if (b.pageId !== pageId) return router.push(`/page/${b.pageId}?block=${r.id}` as any);
    if (isTextType(b.type) || b.type === 'table') setFocus(focusReq(r.id, r.caret));
    else {
      setFocus(null);
      selectIds([r.id]);
    }
  };

  /** The block whose row contains `el` (a block's text, cell, checkbox…). */
  const rowOf = (el: Element | null) =>
    el ? Object.keys(rowViews.current).find((b) => (rowViews.current[b] as any)?.contains?.(el)) ?? null : null;

  /** Keyboard focus on a block's tab stop (its text; else its first focusable part). */
  const focusRowStop = (id: string) => {
    const row = rowViews.current[id] as HTMLElement | undefined;
    if (!row?.querySelector) return;
    const el = row.querySelector<HTMLElement>('[data-blockstop]') ?? tabbables(row)[0];
    el?.focus();
  };

  /** The closest block after (else before) `ids` in `order` that stays on the page. */
  const neighbour = (ids: string[], order: string[] = blockIdsRef.current): string | null => {
    const gone = new Set([...ids, ...expandSelection(ids)]);
    const alive = new Set(liveBlockIds(pageId));
    const at = ids.map((id) => order.indexOf(id)).filter((i) => i >= 0);
    if (!at.length) return null;
    const ok = (id: string | undefined) => !!id && !gone.has(id) && alive.has(id);
    for (let i = Math.max(...at) + 1; i < order.length; i++) if (ok(order[i])) return order[i];
    for (let i = Math.min(...at) - 1; i >= 0; i--) if (ok(order[i])) return order[i];
    return null;
  };

  /** Edit a block again at `caret` (a table: its last active cell); other blocks get selected. */
  const editAt = (id: string, caret: number) => {
    const b = getBlock(id);
    if (!b) return;
    if (isTextType(b.type)) setFocus(focusReq(id, Math.min(caret, b.text.length)));
    else if (b.type === 'table') setFocus(focusReq(id, caret, tableCell(id)));
    else selectIds([id]);
  };

  const restoreFocus = (r: Restore, order: string[]) => {
    const alive = new Set(liveBlockIds(pageId));
    const fallback = (ids: string[]) => {
      const n = neighbour(ids, order);
      if (n) selectIds([n]);
      else titleRef.current?.focus();
    };
    if (r.kind === 'edit') return alive.has(r.id) ? editAt(r.id, r.caret) : fallback([r.id]);
    if (r.kind === 'select') {
      const ids = r.ids.filter((id) => alive.has(id));
      return ids.length ? selectIds(ids) : fallback(r.ids);
    }
    if (r.el.isConnected) r.el.focus();
    else if (alive.has(r.id)) focusRowStop(r.id);
    else fallback([r.id]);
  };

  const closeMenu = (restore = true) => {
    const m = menu;
    setMenu(null);
    if (restore && m?.restore) {
      const r = m.restore;
      afterModalsClose(() => restoreFocus(r, m.order));
    }
  };

  /** ⌘/Ctrl+. (ContextMenu, Shift+F10): menu for the selection, the edited block or the focused block. */
  const keyboardMenu = (): boolean => {
    const order = [...blockIdsRef.current];
    const sel = selectedRef.current;
    if (sel.length) {
      const ids = order.filter((id) => sel.includes(id));
      setMenuInstant(true);
      setMenu({ ids, restore: { kind: 'select', ids }, order });
      return true;
    }
    const a = document.activeElement as any;
    const id = rowOf(a);
    if (!id) return false;
    const field = a.tagName === 'TEXTAREA' || a.tagName === 'INPUT';
    const restore: Restore = field ? { kind: 'edit', id, caret: a.selectionStart ?? 0 } : { kind: 'el', id, el: a };
    setMenuInstant(true);
    setMenu({ ids: [id], restore, order });
    return true;
  };

  /** ⌘/Ctrl+Shift+↑/↓ (Alt+Shift+↑/↓): move the selection, the edited block or the focused block. */
  const keyboardMove = (dir: -1 | 1): boolean => {
    const sel = selectedRef.current;
    if (sel.length) {
      moveBlocksBy(blockIdsRef.current.filter((id) => sel.includes(id)), dir);
      return true;
    }
    const a = document.activeElement as any;
    const id = rowOf(a);
    if (!id) return false;
    const field = a.tagName === 'TEXTAREA' || a.tagName === 'INPUT';
    const caret = field ? (a.selectionStart ?? 0) : 0;
    if (!moveBlocksBy([id], dir)) return true;
    // The row's DOM node moves, which drops focus: take it back.
    if (field) editAt(id, caret);
    else setTimeout(() => focusRowStop(id), 0);
    return true;
  };

  useEffect(() => {
    live.current = {
      clearSelection, modifierClick, moveSelection, notify, selectIds, setFocus, history: runHistory,
      keyboardMenu, keyboardMove, focusRowStop, neighbour,
    };
  });
  useEffect(() => {
    startUndo();
    setUndoFocusSource(() => focusRef.current?.id);
  }, []);

  useEffect(() => {
    live.current.clearSelection(); // another page: the old selection's blocks aren't here
    live.current.setFocus(focusBlockId ? focusReq(focusBlockId, 'end') : null);
    if (focusTitle) setTimeout(() => titleRef.current?.focus(), 50);
  }, [pageId, focusBlockId, focusTitle]);

  // Numbered list counters: restart after any non-numbered block at the same or a lower indent.
  const numbers = useMemo(() => {
    const out: Record<string, number> = {};
    const counters: number[] = [];
    for (const id of blockIds) {
      const b = blocks[id];
      if (!b) continue;
      const lvl = Number(b.indent ?? 0);
      if (b.type === 'numbered') {
        counters.length = lvl + 1;
        counters[lvl] = (counters[lvl] ?? 0) + 1;
        out[id] = counters[lvl];
      } else {
        counters.length = lvl;
      }
    }
    return out;
  }, [blockIds, blocks]);

  useLayoutEffect(() => {
    blockIdsRef.current = blockIds;
  });

  const setBodySelectable = (on: boolean) => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.body.style.userSelect = on ? '' : 'none';
  };

  /** Pointer position in the coordinate space of the rows container (scroll-aware). */
  const pointerY = () => {
    const d = drag.current!;
    return pointer.current.pageY - d.rowsTop0 + (scrollY.current - d.scroll0);
  };

  const updateDrag = () => {
    const d = drag.current;
    if (!d || Number.isNaN(d.rowsTop0)) return;
    const y = pointerY();
    const candidates = blockIdsRef.current.filter((id) => !d.group.includes(id) && layouts.current[id]);
    // Wide layout: left of the page, over the sidebar tree – onto one of its pages.
    const side = sidebarDropTarget();
    if (side && pointer.current.pageX < viewport.current.left) {
      const pageId = side.at(pointer.current.pageX, pointer.current.pageY);
      d.into = pageId ? { pageId } : null;
      d.beforeId = undefined;
      setDropLineY(null);
      setDropBox(null);
      setGhost((g) => (g ? { ...g, top: -10000 } : g)); // the tree row is outlined; no copy left in the page
      return;
    }
    side?.at(-1, -1); // back over the page: no tree row is a target
    const drop = blockDropAt(
      candidates.map((id) => ({ id, ...layouts.current[id], page: getBlock(id)?.type === 'page' })),
      y,
      (id) => d.accepts(getBlock(id)?.childPageId ?? ''),
    );
    if (drop.kind === 'into') {
      // The middle of a sub-page block: into that page (its row is outlined, no line).
      d.into = { blockId: drop.id, pageId: getBlock(drop.id)!.childPageId };
      d.beforeId = undefined;
      setDropLineY(null);
      setDropBox(layouts.current[drop.id]);
      setGhost((g) => (g ? { ...g, top: y + 14 } : g)); // under the pointer, so the target's title stays visible
      return;
    }
    d.into = null;
    setDropBox(null);
    const before = drop.id;
    d.beforeId = before ?? null;
    if (before) setDropLineY(layouts.current[before].y - 2);
    else {
      const last = layouts.current[candidates[candidates.length - 1]];
      setDropLineY(last ? last.y + last.h + 1 : null);
    }
    setGhost((g) => (g ? { ...g, top: y - d.grabOffset } : g));
  };

  const stopAutoScroll = () => {
    if (autoScroll.current.timer) clearInterval(autoScroll.current.timer);
    autoScroll.current = { timer: null, speed: 0 };
  };

  // A page dragged in from the sidebar tree (`linkDropLive` below): where the link to it goes.
  const linkDrop = useRef<{
    pageId: string; // the dragged page
    rowsTop0: number; // NaN until measured
    scroll0: number;
    x: number;
    y: number;
    /** Where the link goes: before this block (null = the end); undefined = not over the page. */
    beforeId: string | null | undefined;
  } | null>(null);
  const [linkHint, setLinkHint] = useState<{ y: number; pageId: string } | null>(null);

  /** Show where the link would go for the pointer at window (x, y); false when it isn't over the page. */
  const updateLinkDrop = (): boolean => {
    const l = linkDrop.current;
    if (!l || Number.isNaN(l.rowsTop0)) return false;
    const v = viewport.current;
    const over = l.x >= v.left && l.x <= v.left + v.width && l.y >= v.top && l.y <= v.top + v.height;
    if (!over) {
      l.beforeId = undefined;
      stopAutoScroll();
      setDropLineY(null);
      setLinkHint(null);
      return false;
    }
    const y = l.y - l.rowsTop0 + (scrollY.current - l.scroll0);
    const ids = blockIdsRef.current.filter((id) => layouts.current[id]);
    // Always between blocks (never into a sub-page, never inside a text): the line, like a block drag.
    const drop = blockDropAt(ids.map((id) => ({ id, ...layouts.current[id], page: false })), y);
    const before = drop.kind === 'before' ? drop.id : null;
    l.beforeId = before;
    const last = layouts.current[ids[ids.length - 1]];
    const lineY = before ? layouts.current[before].y - 2 : last ? last.y + last.h + 1 : 0;
    setDropLineY(lineY);
    setLinkHint((h) => (h?.y === lineY && h.pageId === l.pageId ? h : { y: lineY, pageId: l.pageId }));
    return true;
  };

  /** The scroll view's place in the window (the keyboard, the toolbar and the reorder bar change it). */
  const measureViewport = (then?: () => void) => {
    scrollRef.current?.measureInWindow?.((x: number, y: number, w: number, h: number) => {
      viewport.current = { top: y, height: h, left: x, width: w };
      floating.changed();
      then?.();
    });
  };

  /**
   * Scroll while the pointer is near the top or bottom edge of the page. A drag that starts inside an
   * edge zone (the first or last visible rows) scrolls only once the pointer has left the zone or
   * moved towards that edge – not for being there.
   */
  const handleAutoScroll = (pageY: number) => {
    const EDGE = 60;
    const TOWARDS = 8;
    const { top, height } = viewport.current;
    const e = edges.current;
    if (Date.now() < e.holdUntil) return stopAutoScroll();
    const inTop = pageY < top + EDGE;
    const inBottom = pageY > top + height - EDGE;
    if (!inTop || pageY < e.startY - TOWARDS) e.top = true;
    if (!inBottom || pageY > e.startY + TOWARDS) e.bottom = true;
    let speed = 0;
    if (inTop && e.top) speed = -Math.ceil((top + EDGE - pageY) / 4);
    else if (inBottom && e.bottom) speed = Math.ceil((pageY - (top + height - EDGE)) / 4);
    autoScroll.current.speed = speed;
    if (!speed) return stopAutoScroll();
    if (autoScroll.current.timer) return;
    autoScroll.current.timer = setInterval(() => {
      const max = Math.max(0, contentH.current - viewport.current.height);
      const next = Math.max(0, Math.min(max, scrollY.current + autoScroll.current.speed));
      if (next === scrollY.current) return;
      scrollY.current = next;
      scrollRef.current?.scrollTo({ y: next, animated: false });
      updateDrag();
      updateLinkDrop();
    }, 16);
  };

  /**
   * Measure the rows container and every row in window coordinates into `layouts` (container-relative), then
   * `done(the container's window top)` – unless `current()` says the drag that asked is over.
   */
  const measureRows = (current: () => boolean, done: (top: number) => void) => {
    rowsRef.current?.measureInWindow((_x: number, top: number) => {
      if (!current()) return;
      // Native: onLayout positions are already current. Web: measure every row now.
      const ids = Platform.OS === 'web' ? blockIdsRef.current.filter((b) => rowViews.current[b]) : [];
      let pending = ids.length;
      const fresh: Record<string, { y: number; h: number }> = Platform.OS === 'web' ? {} : { ...layouts.current };
      const finish = () => {
        if (!current()) return;
        layouts.current = fresh;
        done(top);
      };
      if (!pending) return finish();
      for (const b of ids) {
        rowViews.current[b].measureInWindow((_bx: number, y: number, _w: number, h: number) => {
          fresh[b] = { y: y - top, h };
          if (--pending === 0) finish();
        });
      }
    });
  };

  const beginDrag = (id: string, startPageY: number) => {
    // Dragging a selected block drags the whole selection.
    const group = selectedRef.current.includes(id) ? expandSelection(selectedRef.current) : blockGroup(id);
    // Pages the blocks may go into: alive, and never one of the dragged sub-pages or anything inside them.
    const checked = new Map<string, boolean>();
    const accepts = (target: string) => {
      if (!checked.has(target)) {
        const single = group.length === 1 && getBlock(group[0])?.type === 'page';
        const ok = !!target && target !== pageId && isPageAlive(target) && (single
          ? canMovePage(getBlock(group[0])!.childPageId, target)
          : !group.some((id) => { const c = getBlock(id)?.childPageId; return !!c && pagePath(target).includes(c); }));
        checked.set(target, ok);
      }
      return checked.get(target)!;
    };
    const d = {
      group, rowsTop0: NaN, scroll0: scrollY.current, grabOffset: 0, beforeId: undefined as string | null | undefined,
      into: null as { blockId?: string; pageId: string } | null, accepts,
    };
    drag.current = d;
    pointer.current = { pageY: startPageY, pageX: NaN };
    sidebarDropTarget()?.begin(accepts);
    // Phone: a drag that ends editing closes the keyboard – no auto-scroll until the page has its room back.
    const settling = Platform.OS !== 'web' && !!focusRef.current;
    edges.current = { startY: startPageY, top: false, bottom: false, holdUntil: settling ? Date.now() + 400 : 0 };
    measureRows(() => drag.current === d, (top) => {
      const l = layouts.current[id];
      d.rowsTop0 = top;
      d.grabOffset = l ? startPageY - top - l.y : 0;
      setGhost({ id, top: l ? l.y : 0, count: group.length });
      updateDrag();
    });
    measureViewport();
    setFocus(null);
    setBodySelectable(false);
    setDragGroup(group);
  };

  const moveDrag = (_dy: number, pageY: number, pageX?: number) => {
    if (!drag.current) return;
    pointer.current = { pageY, pageX: pageX ?? NaN };
    updateDrag();
    handleAutoScroll(pageY);
  };

  const endDrag = (commit: boolean) => {
    const d = drag.current;
    drag.current = null;
    stopAutoScroll();
    setBodySelectable(true);
    setDragGroup(null);
    setDropLineY(null);
    setDropBox(null);
    setGhost(null);
    sidebarDropTarget()?.end();
    if (commit && d?.into) return dropInto(d.group, d.into.pageId);
    if (!commit || !d || d.beforeId === undefined) return;
    // Skip no-op drops (back where it was).
    const ids = blockIdsRef.current;
    const after = ids[ids.indexOf(d.group[d.group.length - 1]) + 1] ?? null;
    if (d.beforeId === after) return;
    moveGroup(d.group, d.beforeId);
  };

  /** Dropped onto a page (a sub-page block here or a page in the sidebar): like Move to…, one undo step. */
  const dropInto = (group: string[], target: string) => {
    const first = getBlock(group[0]);
    const ok = group.length === 1 && first?.type === 'page'
      ? movePage(first.childPageId, target, 'end')
      : moveBlocksToPage(group, target);
    const n = group.length;
    const title = String(getPage(target)?.title || 'Untitled');
    notify(ok ? `Moved ${n === 1 ? '1 block' : `${n} blocks`} to “${title}”.` : 'A page can’t be moved into itself or one of its sub-pages.');
    if (ok && selectedRef.current.length) clearSelection();
  };

  // ---- a page dragged in from the sidebar tree (wide layout, mouse): a link to it goes where it's dropped ----
  const linkDropLive = useRef<PageLinkDropTarget | null>(null);
  useLayoutEffect(() => {
    linkDropLive.current = {
    begin: (dragged: string) => {
      const l = { pageId: dragged, rowsTop0: NaN, scroll0: scrollY.current, x: -1, y: -1, beforeId: undefined };
      linkDrop.current = l;
      edges.current = { startY: -1, top: true, bottom: true, holdUntil: 0 };
      measureViewport();
      measureRows(() => linkDrop.current === l, (top) => {
        l.rowsTop0 = top;
        l.scroll0 = scrollY.current;
        updateLinkDrop();
      });
    },
    at: (x: number, y: number) => {
      const l = linkDrop.current;
      if (!l) return false;
      l.x = x;
      l.y = y;
      // Until the rows are measured: over the page counts (no line yet), so the tree shows nothing either.
      if (Number.isNaN(l.rowsTop0)) {
        const v = viewport.current;
        return x >= v.left && x <= v.left + v.width && y >= v.top && y <= v.top + v.height;
      }
      if (!updateLinkDrop()) return false;
      handleAutoScroll(y);
      return true;
    },
    end: (commit: boolean) => {
      const l = linkDrop.current;
      linkDrop.current = null;
      stopAutoScroll();
      setDropLineY(null);
      setLinkHint(null);
      if (!commit || !l || l.beforeId === undefined) return;
      const id = insertPageLinkBlock(pageId, l.beforeId, l.pageId);
      if (id) notify(`Linked “${String(getPage(l.pageId)?.title || 'Untitled')}”. The page stays where it is.`);
    },
    };
  });
  // Wide layout: the sidebar is beside the page, so a page dragged out of its tree can be dropped here.
  useEffect(() => {
    if (!isWide || Platform.OS !== 'web') return;
    const off = setPageLinkDropTarget({
      begin: (id) => linkDropLive.current?.begin(id),
      at: (x, y) => !!linkDropLive.current?.at(x, y),
      end: (commit) => linkDropLive.current?.end(commit),
    });
    return () => {
      off();
      linkDropLive.current?.end(false);
    };
  }, [isWide]);

  // Phone: the view registered in ./keepVisible (the / menu, a dropdown, the edited table cell) stays
  // above the keyboard and toolbar. Its bottom comes into view, but its top never leaves at the top.
  const showKeptView = () => {
    const k = keptView();
    if (!k?.view?.measureInWindow || drag.current) return;
    type Box = { y: number; h: number } | null;
    const box = (v: any, then: (b: Box) => void) =>
      v?.measureInWindow ? v.measureInWindow((_x: number, y: number, _w: number, h: number) => then({ y, h })) : then(null);
    measureViewport(() =>
      box(k.around, (around) =>
        box(k.view, (view) => {
          const { top, height } = viewport.current;
          if (keptView() !== k || !height || !view?.h) return;
          const GAP = 8;
          /** How far to scroll for a box at window `y`. */
          const shift = (y: number, h: number) => {
            const room = y - top - GAP; // how far the page may move up
            const under = y + h + GAP - (top + height);
            return under > 0 ? Math.min(under, room) : room < 0 ? room : 0;
          };
          // First the bigger view if all of it fits (the whole table), then the view itself (the cell).
          let by = around?.h && around.h + 2 * GAP <= height ? shift(around.y, around.h) : 0;
          by += shift(view.y - by, view.h);
          if (Math.abs(by) < 1) return;
          scrollRef.current?.scrollTo({ y: Math.max(0, scrollY.current + by), animated: true });
        }),
      ),
    );
  };
  const showKept = useRef(showKeptView);
  useLayoutEffect(() => {
    showKept.current = showKeptView;
  });
  useEffect(() => {
    if (Platform.OS === 'web') return;
    // After this frame's layout; once more when a keyboard that was on its way has settled.
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (ms: number) => {
      const h = setTimeout(() => {
        timers.delete(h);
        showKept.current();
      }, ms);
      timers.add(h);
    };
    const release = setKeepVisibleRunner(() => {
      later(0);
      later(350);
    });
    const sub = Keyboard.addListener('keyboardDidShow', () => later(0));
    return () => {
      release();
      sub.remove();
      timers.forEach(clearTimeout);
    };
  }, []);

  /** Phone: "Drag to reorder" ends editing – the keyboard goes, the handles get the whole page. */
  const startReorder = () => {
    setFocus(null);
    Keyboard.dismiss();
    setReorderMode(true);
  };

  /** "Link…" for a text block: its last selection (or the end of the text). */
  const openBlockLink = (blockId: string) => {
    const b = getBlock(blockId);
    if (b?.type === 'table') {
      // A table: the last active cell's selection (like ⌘/Ctrl+K in the cell).
      const target = tableLinkTarget(blockId, setFocus);
      if (target) setLinkTarget(target);
      return;
    }
    if (!b || !isTextType(b.type) || b.type === 'code') return;
    const s = lastSelection[blockId] ?? { start: b.text.length, end: b.text.length };
    setLinkTarget({
      text: b.text,
      start: Math.min(s.start, b.text.length),
      end: Math.min(s.end, b.text.length),
      blockId,
      apply: (text: string, caret: number) => {
        updateBlock(blockId, { text });
        setFocus(focusReq(blockId, caret));
      },
    });
  };

  // The handlers the rows call through the API below. The API object only changes with its deps (rows re-render
  // when it does); its handler calls go to the latest closures. Rows call them from events and passive effects only.
  const handlers = { setFocus, openBlockLink, selectBlock, selectEditingBlock, handleTap, beginDrag, moveDrag, endDrag };
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });

  const api: EditorApi = useMemo(
    () => ({
      pageId,
      focus,
      getFocusId: () => focusRef.current?.id,
      getFocus: () => focusRef.current,
      setFocus: (f) => latest.current.setFocus(f),
      openMenu: (id) => setMenuFor(id),
      openLink: setLinkTarget,
      openBlockLink: (id) => latest.current.openBlockLink(id),
      notify,
      isWide,
      reorderMode,
      setReorderMode,
      selected,
      selecting,
      setSelecting,
      selectBlock: (id, how) => latest.current.selectBlock(id, how),
      selectEditingBlock: (id) => latest.current.selectEditingBlock(id),
      handleTap: (id) => latest.current.handleTap(id),
      dragGroup,
      registerLayout: (id, y, h) => {
        if (Platform.OS !== 'web') layouts.current[id] = { y, h };
      },
      registerRow: (id, view) => {
        if (view) rowViews.current[id] = view;
        else delete rowViews.current[id];
      },
      beginDrag: (id, startPageY) => latest.current.beginDrag(id, startPageY),
      moveDrag: (dy, pageY, pageX) => latest.current.moveDrag(dy, pageY, pageX),
      endDrag: (commit) => latest.current.endDrag(commit),
    }),
    [pageId, focus, isWide, reorderMode, dragGroup, selected, selecting],
  );

  const focusFirstOrCreate = () => {
    const first = liveBlockIds(pageId).find((id) => isTextType(getBlock(id)!.type));
    setFocus(focusReq(first ?? addBlock(pageId, null), 0));
  };

  const clickBelow = () => {
    const ids = liveBlockIds(pageId);
    const last = getBlock(ids[ids.length - 1] ?? '');
    if (last && last.type === 'text' && !last.text) setFocus(focusReq(ids[ids.length - 1], 0));
    else setFocus(focusReq(addBlock(pageId, undefined), 0));
  };

  const titleStyle = { color: t.text, fontSize: isWide ? 38 : 30, lineHeight: isWide ? 46 : 38, fontWeight: '700' as const };

  const focusedBlock = focus ? getBlock(focus.id) : undefined;
  const showToolbar = !!focusedBlock && (Platform.OS !== 'web' || !isWide);
  const contentWidth = Math.min(width, MAX_WIDTH) - (isWide ? 0 : 0);
  /** "Move to…" shows under the selection's last block, indented like its first. */
  const moveSel = moving ? expandSelection(selected) : [];
  const moveAfter = moveSel[moveSel.length - 1];
  const closeMove = () => {
    setMoving(false);
    // Esc (or a press on nothing focusable): keyboard focus back to the selection.
    afterModalsClose(() => {
      const a = typeof document !== 'undefined' ? document.activeElement : null;
      if ((!a || a === document.body) && selectedRef.current.length) selectIds(selectedRef.current);
    });
  };

  return (
    <EditorContext.Provider value={api}>
      <FloatProvider value={floating}>
        <KeyboardRoom offset={insets.top}>
          {reorderMode && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingHorizontal: 16,
                paddingVertical: 10,
                backgroundColor: t.accentSoft,
                borderBottomWidth: 1,
                borderBottomColor: t.border,
              }}
            >
              <GripIcon size={16} color={t.muted} />
              <Text style={{ color: t.text, fontSize: 14, flex: 1, marginLeft: 6 }}>Drag the handles to reorder blocks</Text>
              <Pressable onPress={() => setReorderMode(false)} hitSlop={8}>
                <Text style={{ color: t.accent, fontSize: 15, fontWeight: '600' }}>Done</Text>
              </Pressable>
            </View>
          )}
          <ScrollView
            ref={scrollRef}
            style={{ flex: 1 }}
            scrollEnabled={!dragGroup}
            scrollEventThrottle={16}
            onScroll={(e) => {
              scrollY.current = e.nativeEvent.contentOffset.y;
              if (drag.current) updateDrag();
              if (linkDrop.current) updateLinkDrop();
              if (Platform.OS !== 'web') floating.changed(); // web: the menus listen to scroll events themselves
            }}
            onContentSizeChange={(_w, h) => (contentH.current = h)}
            // The keyboard, the toolbar or the reorder bar came or went: the drag's edge zones follow.
            onLayout={() => measureViewport()}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: isWide ? 72 : 18, paddingTop: isWide ? 40 : 16, paddingBottom: 40, flexGrow: 1 }}
          >
            <View style={{ width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', flexGrow: 1 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
              <View ref={titleBoxRef} style={{ marginBottom: 12 }}>
                {/* Hidden mirror sizes the multi-line title on every platform. */}
                <Text style={[titleStyle, { opacity: 0 }]}>{title || 'Untitled'}</Text>
                <TextInput
                  ref={titleRef}
                  value={title}
                  onChangeText={(v) => {
                    if (v.includes('\n')) {
                      setPageTitle(pageId, v.replace(/\n/g, ''));
                      focusFirstOrCreate();
                    } else setPageTitle(pageId, v);
                  }}
                  submitBehavior={Platform.OS === 'web' ? 'newline' : 'submit'}
                  onSubmitEditing={Platform.OS === 'web' ? undefined : focusFirstOrCreate}
                  placeholder="Untitled"
                  placeholderTextColor={t.faint}
                  multiline
                  scrollEnabled={false}
                  style={[
                    titleStyle,
                    { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, padding: 0, textAlignVertical: 'top' },
                    Platform.OS === 'web' ? ({ outlineStyle: 'none', resize: 'none', overflow: 'hidden' } as any) : null,
                  ]}
                />
              </View>
              <View ref={rowsRef}>
                {blockIds.map((id) => (
                  <React.Fragment key={id}>
                    <BlockRow id={id} number={numbers[id] ?? 0} containerWidth={contentWidth} />
                    {linkTarget?.blockId === id && (
                      // ⌘/Ctrl+K / "Link…": the link dropdown, floating under its block (or table).
                      <LinkPrompt
                        target={linkTarget}
                        onClose={() => setLinkTarget(null)}
                        anchor={() => rowViews.current[id]}
                        dx={(getBlock(id)?.indent ?? 0) * INDENT}
                      />
                    )}
                    {moveAfter === id && (
                      // "Move to…" for the selected blocks: the same dropdown, under the selection.
                      <MovePrompt
                        pageId={pageId}
                        selected={selected}
                        onDone={clearSelection}
                        onNewPage={() => setNameRequest((n) => n + 1)}
                        onClose={closeMove}
                        anchor={() => rowViews.current[id]}
                        dx={(getBlock(moveSel[0])?.indent ?? 0) * INDENT}
                      />
                    )}
                  </React.Fragment>
                ))}
                {ghost && <DragGhost id={ghost.id} top={ghost.top} count={ghost.count} />}
                {dropBox && (
                  <View
                    pointerEvents="none"
                    style={{ position: 'absolute', left: -4, right: -4, top: dropBox.y - 1, height: dropBox.h + 2, borderRadius: 6, borderWidth: 2, borderColor: t.accent }}
                  />
                )}
                {dropLineY !== null && (
                  <View
                    pointerEvents="none"
                    style={{ position: 'absolute', left: 0, right: 0, top: dropLineY, height: 3, borderRadius: 2, backgroundColor: t.accent }}
                  />
                )}
                {linkHint && <LinkDropHint pageId={linkHint.pageId} top={linkHint.y} />}
              </View>
              <Pressable
                onPress={clickBelow}
                // A click here starts typing in a block below: an I-beam, not a hand.
                style={[{ flexGrow: 1, minHeight: 160 }, Platform.OS === 'web' ? ({ cursor: 'text' } as any) : null]}
                accessibilityLabel="Add a block"
              />
              <Backlinks pageId={pageId} />
              {/* Last, so the menus in it are drawn over every block and the "Add a block" area. */}
              <FloatingLayer store={floating} />
            </View>
            {marquee && (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  ...marquee,
                  backgroundColor: t.accentSoft,
                  borderWidth: 1,
                  borderColor: t.accent,
                  borderRadius: 2,
                  opacity: 0.6,
                  zIndex: 10,
                }}
              />
            )}
          </ScrollView>
          {(selected.length > 0 || selecting) && (
            <SelectionBar
              selected={selected}
              floating={isWide}
              onDone={clearSelection}
              onMoveTo={() => setMoving(true)}
              nameRequest={nameRequest}
            />
          )}
          {!!toast && (
            <View
              pointerEvents="none"
              style={{ position: 'absolute', top: 12, alignSelf: 'center', backgroundColor: t.text, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 }}
            >
              <Text style={{ color: t.bg, fontSize: 14 }}>{toast}</Text>
            </View>
          )}
          {showToolbar && focusedBlock && !selecting && (
            <EditToolbar
              onIndent={() => indent(focus!.id, 1)}
              onOutdent={() => indent(focus!.id, -1)}
              onToggleCheckbox={() => {
                const b = getBlock(focus!.id)!;
                if (isTextType(b.type)) updateBlock(focus!.id, { type: b.type === 'todo' ? 'text' : 'todo' });
              }}
              onToggleTask={() => {
                const b = getBlock(focus!.id)!;
                if (isTextType(b.type)) updateBlock(focus!.id, { type: b.type === 'task' ? 'text' : 'task' });
              }}
              // Return makes the next block everywhere but in code, where it is a new line: there the toolbar does it.
              onNewBelow={
                focusedBlock.type === 'code'
                  ? () => {
                      const b = getBlock(focus!.id)!;
                      setFocus(focusReq(addBlock(pageId, focus!.id, { indent: b.indent }), 0));
                    }
                  : undefined
              }
              onLink={(isTextType(focusedBlock.type) && focusedBlock.type !== 'code') || focusedBlock.type === 'table' ? () => openBlockLink(focus!.id) : undefined}
              onMenu={() => setMenuFor(focus!.id)}
              onUndo={() => runHistory('undo')}
              onRedo={() => runHistory('redo')}
              onDone={() => setFocus(null)}
            />
          )}
        </KeyboardRoom>
        <BlockMenu
          blockIds={menu?.ids ?? null}
          onClose={closeMenu}
          instant={menuInstant}
          onMoveTo={menu?.restore?.kind === 'select' ? () => setMoving(true) : undefined}
          onReorder={!isWide ? startReorder : undefined}
          onLink={openBlockLink}
          onSelect={(id) => {
            setFocus(null);
            if (!isWide) setSelecting(true);
            selectBlock(id, 'only');
          }}
        />
        {Platform.OS === 'web' && isWide && <SelectionToolbar />}
      </FloatProvider>
    </EditorContext.Provider>
  );
}

/** Touch target of a toolbar button (pt). */
const TOOL = 44;
/** Toolbar icons and letters grow with the system text size up to 1.2× (24 pt), so they stay inside 44 pt. */
const TOOL_MAX_SCALE = 1.2;
const toolIcon = (k: number) => Math.round(20 * k);
/** Narrowest a toolbar button may get to show one more of them. */
const MIN_TOOL = 40;
/** Steps of the fade at the end of the toolbar while it scrolls on (no gradients without a dependency). */
const FADE = [0.25, 0.5, 0.75];
/** Room the divider after the format buttons takes: 2 pt padding, 1 pt line, 2 pt margin. */
const FORMAT_DIVIDER = 5;
/** The format buttons shown in the toolbar while text is selected (link is in the block row already). */
const TOOL_FORMATS = FORMAT_BUTTONS.filter((b) => b.action !== 'link');

/**
 * Width of a toolbar button when `count` of them share `room` pt. If they don't all fit, the last one in
 * view is cut a little past its middle – that, and a short fade, hint that the row scrolls (a row that ended
 * exactly at a button edge, as on 375 pt phones, hid Undo and Redo without a hint). Between 40 and ~46 pt;
 * 44 when all fit.
 */
function toolWidth(room: number, count: number): number {
  if (room <= 0 || count * TOOL <= room) return TOOL;
  if (count * MIN_TOOL <= room) return room / count; // all fit when a little narrower
  const shown = Math.floor(room / MIN_TOOL - 0.6); // whole buttons in view, plus 0.6 of one
  return room / (shown + 0.6);
}

/** A button of the phone edit toolbar: a drawn icon, centred in a 44 pt touch target. */
function B({ icon: Icon, onPress, a11y, width }: { icon: (p: { size?: number; color: string }) => React.ReactElement; onPress: () => void; a11y: string; width: number }) {
  const t = useTheme();
  const size = toolIcon(useIconScale(TOOL_MAX_SCALE, 1));
  return (
    <Pressable
      accessibilityLabel={a11y}
      onPress={onPress}
      style={({ pressed }) => ({ width, height: TOOL, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.45 : 1 })}
    >
      <Icon size={size} color={t.text} />
    </Pressable>
  );
}

function EditToolbar(p: {
  onIndent: () => void;
  onOutdent: () => void;
  onToggleCheckbox: () => void;
  onToggleTask: () => void;
  /** Only in code blocks (Return types a new line there). */
  onNewBelow?: () => void;
  onLink?: () => void;
  onMenu: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onDone: () => void;
}) {
  const t = useTheme();
  // With text selected in the field: format buttons first (the OS selection menu has none).
  const formats = useFormatSelection();
  const run = (a: FormatAction) => formatTarget()?.run(a);
  // Width of the scrolling part (all but Done); minus its padding and the format group's divider.
  const [room, setRoom] = useState(0);
  const count = (formats ? TOOL_FORMATS.length : 0) + 7 + (p.onNewBelow ? 1 : 0) + (p.onLink ? 1 : 0);
  const width = toolWidth(room - 4 - (formats ? FORMAT_DIVIDER : 0), count);
  // While more buttons are off to the right, the row fades out at its end.
  const [scrollX, setScrollX] = useState(0);
  const more = scrollX + room < 4 + count * width + (formats ? FORMAT_DIVIDER : 0) - 1;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: t.border, backgroundColor: t.sidebar }}>
      <View style={{ flex: 1 }}>
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="always"
          onLayout={(e) => setRoom(e.nativeEvent.layout.width)}
          onScroll={(e) => setScrollX(e.nativeEvent.contentOffset.x)}
          scrollEventThrottle={32}
          contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 2 }}
        >
          {formats && (
            // Web: a press must not move focus out of the field (the selection would go with it).
            <View
              role="toolbar"
              aria-label="Format text"
              style={{ flexDirection: 'row', alignItems: 'center', borderRightWidth: 1, borderRightColor: t.border, paddingRight: 2, marginRight: FORMAT_DIVIDER - 3 }}
              {...({ onMouseDown: (e: any) => e.preventDefault() } as object)}
            >
              {TOOL_FORMATS.map((b) => {
                const on = (formats.active as string[]).includes(b.action);
                return (
                  <Pressable
                    key={b.action}
                    accessibilityLabel={b.name}
                    accessibilityState={{ selected: on }}
                    aria-pressed={on}
                    onPress={() => run(b.action)}
                    style={{ width, height: TOOL, alignItems: 'center', justifyContent: 'center' }}
                  >
                    {/* The "on" tint is a smaller chip inside the full touch target. */}
                    <View style={{ width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? t.accentSoft : 'transparent' }}>
                      <FormatGlyph action={b.action} on={on} />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
          <B width={width} icon={OutdentIcon} a11y="Outdent" onPress={p.onOutdent} />
          <B width={width} icon={IndentIcon} a11y="Indent" onPress={p.onIndent} />
          <B width={width} icon={CheckboxIcon} a11y="Toggle checkbox" onPress={p.onToggleCheckbox} />
          <B width={width} icon={TaskIcon} a11y="Toggle to-do" onPress={p.onToggleTask} />
          {p.onNewBelow && <B width={width} icon={ReturnIcon} a11y="New block below" onPress={p.onNewBelow} />}
          {p.onLink && <B width={width} icon={LinkIcon} a11y="Link" onPress={p.onLink} />}
          <B width={width} icon={MoreIcon} a11y="Block menu" onPress={p.onMenu} />
          <B width={width} icon={UndoIcon} a11y="Undo" onPress={p.onUndo} />
          <B width={width} icon={RedoIcon} a11y="Redo" onPress={p.onRedo} />
        </ScrollView>
        {more && (
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, right: 0, flexDirection: 'row' }}>
            {FADE.map((o) => (
              <View key={o} style={{ width: 3, backgroundColor: t.sidebar, opacity: o }} />
            ))}
          </View>
        )}
      </View>
      <Pressable onPress={p.onDone} style={{ height: TOOL, justifyContent: 'center', paddingHorizontal: 14 }}>
        <Text maxFontSizeMultiplier={TOOL_MAX_SCALE} style={{ color: t.accent, fontSize: 15, fontWeight: '600' }}>
          Done
        </Text>
      </Pressable>
    </View>
  );
}

/**
 * Phone toolbar face of a format button. B and S stay letters (that is what these buttons look like
 * everywhere), set on one 22 pt line so they share a centre with the drawn icons.
 */
function FormatGlyph({ action, on }: { action: FormatAction; on: boolean }) {
  const t = useTheme();
  const color = on ? t.accent : t.text;
  const size = toolIcon(useIconScale(TOOL_MAX_SCALE, 1));
  const letter = { color, fontSize: 18, lineHeight: 22, textAlign: 'center' as const };
  const scaled = { maxFontSizeMultiplier: TOOL_MAX_SCALE };
  switch (action) {
    case 'bold':
      return <Text {...scaled} style={[letter, { fontWeight: '700' }]}>B</Text>;
    case 'italic':
      return <ItalicIcon size={size} color={color} />;
    case 'strike':
      return <Text {...scaled} style={[letter, { fontWeight: '500', textDecorationLine: 'line-through' }]}>S</Text>;
    case 'code':
      return <CodeIcon size={size} color={color} />;
    default:
      return (
        <View style={{ width: 24, height: 24, borderRadius: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: t.highlight }}>
          <Text {...scaled} style={[letter, { color: t.text, fontSize: 16 }]}>A</Text>
        </View>
      );
  }
}

/** Floating preview of the dragged block that follows the pointer. */
/** Under the drop line while a page from the sidebar is over the page: what the drop will do. */
function LinkDropHint({ pageId, top }: { pageId: string; top: number }) {
  const t = useTheme();
  const k = useIconScale();
  const color = usePageSpaceTextColor(pageId);
  const title = (useCell('pages', pageId, 'title') as string | undefined) || 'Untitled';
  return (
    <View
      pointerEvents="none"
      testID="link-drop-hint"
      style={{
        position: 'absolute', top: top + 8, left: 0, maxWidth: '100%', zIndex: 5,
        flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6,
        backgroundColor: t.card, borderWidth: 1, borderColor: t.popoverBorder,
        shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 4,
      }}
    >
      <LinkIcon size={Math.round(15 * k)} color={color} />
      <Text numberOfLines={1} style={{ color: t.text, fontSize: 14, flexShrink: 1 }}>
        Link to <Text style={{ color, fontWeight: '600' }}>{title}</Text> here
        <Text style={{ color: t.muted }}> · the page isn’t moved</Text>
      </Text>
    </View>
  );
}

function DragGhost({ id, top, count }: { id: string; top: number; count: number }) {
  const t = useTheme();
  const iconK = useIconScale();
  const b = getBlock(id);
  const childTitle = (useCell('pages', b?.childPageId ?? '__none__', 'title') as string | undefined) || 'Untitled';
  if (!b) return null;
  // Blocks that have a mark of their own in the page show their type's icon in front.
  const marked = b.type === 'page' || b.type === 'image' || b.type === 'table' || b.type === 'todo' || b.type === 'task';
  const label =
    b.type === 'page' ? childTitle :
    b.type === 'image' ? 'Image' :
    b.type === 'divider' ? '———' :
    b.type === 'table' ? 'Table' :
    b.type === 'bullet' ? `• ${b.text}` :
    b.text || ' ';
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top,
        left: b.indent * 26,
        right: 0,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        backgroundColor: t.card,
        borderWidth: 1,
        borderColor: t.border,
        shadowColor: '#000',
        shadowOpacity: 0.18,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
        elevation: 6,
        opacity: 0.95,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      }}
    >
      {marked && <BlockTypeIcon type={b.type} size={Math.round(16 * iconK)} color={t.muted} />}
      <Text numberOfLines={1} style={{ color: t.text, fontSize: 15, flex: 1, fontFamily: b.type === 'code' ? mono : undefined }}>
        {label}
      </Text>
      {count > 1 && <Text style={{ color: t.muted, fontSize: 12 }}>+{count - 1}</Text>}
    </View>
  );
}

/** "Linked from": live pages whose blocks or table cells link to this page (updates live). */
function Backlinks({ pageId }: { pageId: string }) {
  const t = useTheme();
  // Re-read when blocks, cells or pages change; scanning text for "(page:<id>)" is cheap.
  useTable('blocks');
  useTable('tableCells');
  useTable('pages');
  useTable('spaces');
  const iconK = useIconScale(); // like the titles next to it
  const list = backlinks(pageId);
  if (!list.length) return null;
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: t.border, marginTop: 8, paddingTop: 12, paddingBottom: 8 }}>
      <Text style={{ color: t.muted, fontSize: 12, fontWeight: '600', marginBottom: 4 }}>
        {`Linked from ${list.length} page${list.length === 1 ? '' : 's'}`}
      </Text>
      {list.map((p) => (
        <BacklinkRow key={p.id} id={p.id} path={p.path} iconSize={Math.round(14 * iconK)} />
      ))}
    </View>
  );
}

/** One "Linked from" row: like a page link, the title and its mark in the colour of the page's space. */
function BacklinkRow({ id, path, iconSize }: { id: string; path: string[]; iconSize: number }) {
  const t = useTheme();
  const color = usePageSpaceTextColor(id);
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => router.push(`/page/${id}` as any)}
      style={({ hovered, pressed }: any) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 6,
        paddingHorizontal: 6,
        marginHorizontal: -6,
        borderRadius: 6,
        backgroundColor: hovered || pressed ? t.hover : 'transparent',
      })}
    >
      <PageIcon size={iconSize} color={color} />
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 14 }}>
        <Text style={{ color, fontWeight: '500' }}>{path[path.length - 1]}</Text>
        {path.length > 1 && <Text style={{ color: t.muted }}>{'  ' + path.slice(0, -1).join(' / ')}</Text>}
      </Text>
    </Pressable>
  );
}
