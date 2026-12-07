/**
 * Drag and drop in the sidebar page tree (src/ui/Sidebar.tsx): drag a page onto another to make it a sub-page,
 * or between rows to move it there. Where it lands: src/lib/treeDrop.ts; the move itself: `movePage` in
 * src/data/model.ts (one block move, one undo step).
 *
 * - Mouse: press a row and move a few pixels (a click still opens the page).
 * - Touch (phone drawer, touch screens): long-press a row, then drag; a plain swipe still scrolls the list.
 * - While dragging: the page (and its sub-pages) is dimmed and a copy follows the pointer, the target row is
 *   outlined or a line shows the spot; near the list's top / bottom edge it scrolls; resting over a folded
 *   page unfolds it. Esc cancels (keyboard). Drops that would change nothing or aren't allowed show nothing.
 * - Mouse, wide layout: carried out of the tree to the right and over the open page's editor, the page is not
 *   moved – the editor shows where a link to it goes, and the drop inserts that link (`pageLinkDropTarget`).
 */
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, PanResponder, Platform, Text, View } from 'react-native';
import { canMovePage, getBlock, getPage, movePage, type PagePlace } from '@/data/model';
import { mouseReleased, pressIsMouse, pressStartedIn } from '@/editor/mouseButtons';
import { type TreeDrop, treeDropAt, type TreeRow } from '@/lib/treeDrop';
import { PageIcon, useIconScale } from './icons';
import { useTheme } from './theme';

/** Row geometry in Sidebar.tsx: paddingLeft 6 + depth × 14, plus the Row's own 10 before the chevron. */
const TREE_INDENT = 14;
const TREE_PAD = 16;
const LONG_PRESS_MS = 450;
/** Touch: moving further than this before the long press fires means scrolling. */
const TOUCH_SLOP = 8;
/** Mouse: moving further than this with the button held starts a drag. */
const MOUSE_SLOP = 4;
const UNFOLD_MS = 600;
const EDGE = 40;

type RowReg = { view: any; depth: number; open: boolean; hasChildren: boolean; setOpen: (open: boolean) => void };
export type Overlay = { drop: TreeDrop | null; target: TreeRow | null; ghostTop: number; ghostLeft: number; ghostWidth: number; pageId: string } | null;

type Drag = {
  id: string;
  mouse: boolean;
  /** Rows relative to the tree's top-left, measured with the list scrolled to `scrollAt` (null until measured). */
  rows: TreeRow[] | null;
  treeTop: number;
  treeLeft: number;
  treeWidth: number;
  scrollAt: number;
  drop: TreeDrop | null;
  valid: Map<string, boolean>;
  startY: number;
  edgeTop: boolean;
  edgeBottom: boolean;
  unfoldFor: string;
  unfoldTimer: ReturnType<typeof setTimeout> | null;
  /** The pointer has taken over the gesture (touch: the first move after the long press). */
  granted: boolean;
  /** Blocks dragged in the editor (no page of the tree is moving): which pages may take them. */
  accepts?: (pageId: string) => boolean;
  /** The pointer is over the open page's editor: dropping links the page there instead of moving it. */
  overEditor?: boolean;
};

/**
 * The open page's editor as a drop target for a page dragged out of the sidebar tree (wide layout, mouse): the
 * drop inserts a link to that page. The tree calls begin when a mouse drag starts, at for every move (true =
 * the editor shows the spot and takes the drop), end when it stops (commit = insert the link at the spot).
 */
export type PageLinkDropTarget = {
  begin: (pageId: string) => void;
  at: (x: number, y: number) => boolean;
  end: (commit: boolean) => void;
};

let linkDropTarget: PageLinkDropTarget | null = null;
/** The editor registers itself while it can take a dragged page (wide layout); returns the unregister function. */
export function setPageLinkDropTarget(t: PageLinkDropTarget): () => void {
  linkDropTarget = t;
  return () => {
    if (linkDropTarget === t) linkDropTarget = null;
  };
}

/**
 * The sidebar tree as a drop target for blocks dragged in the page editor (wide layout, where both are visible):
 * only "onto a page". The editor calls begin when its drag starts, at for every move, end when it stops.
 */
type EditorDropTarget = {
  begin: (accepts: (pageId: string) => boolean) => void;
  /** The page under the window point, if it accepts the blocks (its row is outlined), else null. */
  at: (x: number, y: number) => string | null;
  end: () => void;
};

let editorDropTarget: EditorDropTarget | null = null;
/** The sidebar tree, when one is mounted. */
export const sidebarDropTarget = () => editorDropTarget;

export type TreeDragApi = {
  /** Rows tell where they are and how to unfold them. Returns the unregister function. */
  register: (pageId: string, reg: RowReg) => () => void;
  /** The tree's container (positions are measured relative to it). */
  setTree: (view: any) => void;
  /** Props for the View around a row's pressable. */
  rowProps: (pageId: string) => object;
  /** Called by the row's onPressOut: a touch that ends before dragging cancels the long press. */
  pressOut: () => void;
  /** True right after a drag (or a long press that armed one): the row's press must not open the page. */
  swallowPress: () => boolean;
  setOverlay: (f: ((o: Overlay) => void) | null) => void;
  /** Unfold a page's row (after a page was moved into it). */
  unfold: (pageId: string) => void;
  /** Tell screen readers what happened (web: the sidebar's live region; native: an announcement). */
  announce: (msg: string) => void;
};

const TreeDragContext = createContext<{ api: TreeDragApi | null; draggingId: string | null }>({ api: null, draggingId: null });
export const useTreeDrag = () => useContext(TreeDragContext);

type Setters = {
  setDraggingId: (id: string | null) => void;
  setScrollEnabled: (on: boolean) => void;
  setAnnouncement: (msg: string) => void;
};

/** The drag controller for one sidebar (plain closures, created once per sidebar). */
function createTreeDrag(setters: Setters) {
  let scrollView: any = null;
  const rows = new Map<string, RowReg>();
  let tree: any = null;
  let overlay: ((o: Overlay) => void) | null = null;
  let press: { id: string; mouse: boolean; x: number; y: number; timer: ReturnType<typeof setTimeout> | null } | null = null;
  let drag: Drag | null = null;
  let swallowUntil = 0;
  let scrollY = 0;
  let contentH = 0;
  let viewport = { top: 0, height: 0 };
  let pointer = { x: 0, y: 0 };
  let auto: { timer: ReturnType<typeof setInterval> | null; speed: number } = { timer: null, speed: 0 };

  const setBodySelectable = (on: boolean) => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.body.style.userSelect = on ? '' : 'none';
  };

  const placeOf = (d: TreeDrop): [string, PagePlace] =>
    d.kind === 'onto' ? [d.pageId, 'end'] : [d.parentId, d.before ? { before: d.before } : { after: d.after! }];

  const isValid = (dr: Drag, d: TreeDrop) => {
    const [parent, place] = placeOf(d);
    const key = `${parent}|${JSON.stringify(place)}`;
    if (!dr.valid.has(key)) dr.valid.set(key, canMovePage(dr.id, parent, place));
    return dr.valid.get(key)!;
  };

  const stopUnfold = (dr: Drag) => {
    if (dr.unfoldTimer) clearTimeout(dr.unfoldTimer);
    dr.unfoldTimer = null;
    dr.unfoldFor = '';
  };

  const update = () => {
    const dr = drag;
    if (!dr?.rows) return;
    const relY = pointer.y - (dr.treeTop - (scrollY - dr.scrollAt));
    const relX = pointer.x - dr.treeLeft;
    // Out of the tree to the right, over the editor: a link goes there; nothing in the tree is a target.
    if (!dr.accepts && dr.mouse) {
      dr.overEditor = relX > dr.treeWidth && !!linkDropTarget?.at(pointer.x, pointer.y);
      if (dr.overEditor) {
        dr.drop = null;
        stopUnfold(dr);
        return overlay?.({ drop: null, target: null, ghostTop: 0, ghostLeft: 0, ghostWidth: 0, pageId: '' });
      }
    }
    const raw = treeDropAt(dr.rows, relY, (relX - TREE_PAD) / TREE_INDENT);
    const inside = relX >= 0 && relX <= dr.treeWidth;
    const drop = dr.accepts
      ? raw?.kind === 'onto' && inside && dr.accepts(raw.pageId) ? raw : null
      : raw && isValid(dr, raw) ? raw : null;
    dr.drop = drop;
    const target = drop?.kind === 'onto' ? dr.rows.find((r) => r.id === drop.pageId) ?? null : null;
    // Resting over a folded page with sub-pages unfolds it.
    if (target && target.hasChildren && !target.open) {
      if (dr.unfoldFor !== target.id) {
        stopUnfold(dr);
        dr.unfoldFor = target.id;
        dr.unfoldTimer = setTimeout(() => {
          if (drag !== dr) return;
          rows.get(target.id)?.setOpen(true);
          setTimeout(() => drag === dr && measure(dr), 50);
        }, UNFOLD_MS);
      }
    } else stopUnfold(dr);
    // The dragged page follows the pointer beside it (mouse) or above the finger, never over the target.
    const ghostLeft = Math.max(4, Math.min(dr.treeWidth - 120, dr.mouse ? relX + 14 : relX - 40));
    const ghostTop = dr.mouse ? relY + 14 : relY - 64;
    if (dr.accepts) return overlay?.({ drop, target, ghostTop: 0, ghostLeft: 0, ghostWidth: 0, pageId: '' });
    overlay?.({ drop, target, ghostTop, ghostLeft, ghostWidth: Math.min(220, dr.treeWidth - ghostLeft - 4), pageId: dr.id });
  };

  /** Positions of the visible rows, relative to the tree (rows of folded pages aren't mounted). */
  const measure = (dr: Drag, then?: () => void) => {
    if (!tree?.measureInWindow) return;
    tree.measureInWindow((x: number, y: number, w: number) => {
      if (drag !== dr) return;
      const at = scrollY;
      const entries = [...rows.entries()].filter(([, r]) => r.view?.measureInWindow);
      const out: TreeRow[] = [];
      let pending = entries.length;
      const done = () => {
        if (drag !== dr) return;
        dr.rows = out.filter((r) => r.height > 0).sort((a, b) => a.top - b.top);
        dr.treeTop = y;
        dr.treeLeft = x;
        dr.treeWidth = w;
        dr.scrollAt = at;
        then?.();
        update();
      };
      if (!pending) return done();
      for (const [id, r] of entries) {
        r.view.measureInWindow((_x: number, ry: number, _w: number, h: number) => {
          out.push({ id, depth: r.depth, top: ry - y, height: h, open: r.open, hasChildren: r.hasChildren });
          if (--pending === 0) done();
        });
      }
    });
  };

  const stopAutoScroll = () => {
    if (auto.timer) clearInterval(auto.timer);
    auto = { timer: null, speed: 0 };
  };

  /**
   * Scroll while the pointer is near the list's top or bottom edge – once it has been away from that edge,
   * or moved towards it, so a drag that starts on the last visible row doesn't scroll right away.
   */
  const autoScroll = () => {
    const dr = drag;
    if (!dr) return;
    const { top, height } = viewport;
    const y = pointer.y;
    if (dr.overEditor) return stopAutoScroll(); // the editor scrolls itself
    const inTop = y < top + EDGE;
    const inBottom = y > top + height - EDGE;
    if (!inTop || y < dr.startY - 8) dr.edgeTop = true;
    if (!inBottom || y > dr.startY + 8) dr.edgeBottom = true;
    let speed = 0;
    if (inTop && dr.edgeTop) speed = -Math.ceil((top + EDGE - y) / 4);
    else if (inBottom && dr.edgeBottom) speed = Math.ceil((y - (top + height - EDGE)) / 4);
    auto.speed = speed;
    if (!speed) return stopAutoScroll();
    if (auto.timer) return;
    auto.timer = setInterval(() => {
      const max = Math.max(0, contentH - viewport.height);
      const next = Math.max(0, Math.min(max, scrollY + auto.speed));
      if (next === scrollY) return;
      scrollY = next;
      scrollView?.scrollTo({ y: next, animated: false });
      update();
    }, 16);
  };

  const start = (id: string, mouse: boolean, x: number, y: number) => {
    const dr: Drag = {
      id, mouse, rows: null, treeTop: 0, treeLeft: 0, treeWidth: 0, scrollAt: 0, drop: null, valid: new Map(),
      startY: y, edgeTop: false, edgeBottom: false, unfoldFor: '', unfoldTimer: null, granted: false,
    };
    drag = dr;
    pointer = { x, y };
    swallowUntil = Infinity;
    setters.setDraggingId(id);
    setters.setScrollEnabled(false);
    setBodySelectable(false);
    scrollView?.measureInWindow?.((_x: number, top: number, _w: number, height: number) => (viewport = { top, height }));
    if (mouse) linkDropTarget?.begin(id);
    measure(dr);
  };

  const end = (commit: boolean) => {
    if (press?.timer) clearTimeout(press.timer);
    press = null;
    const dr = drag;
    drag = null;
    stopAutoScroll();
    if (!dr) return;
    stopUnfold(dr);
    swallowUntil = Date.now() + 400;
    setters.setDraggingId(null);
    setters.setScrollEnabled(true);
    setBodySelectable(true);
    overlay?.(null);
    if (dr.mouse && !dr.accepts) linkDropTarget?.end(commit && !!dr.overEditor);
    if (!commit || !dr.drop) return;
    const [parent, place] = placeOf(dr.drop);
    const wasParent = parentOf(dr.id);
    if (!movePage(dr.id, parent, place)) return;
    if (dr.drop.kind === 'onto') rows.get(parent)?.setOpen(true);
    api.announce(movedMessage(dr.id, parent, wasParent));
  };

  const cancelPress = () => {
    if (press?.timer) clearTimeout(press.timer);
    press = null;
  };

  const api: TreeDragApi = {
    register: (pageId, reg) => {
      rows.set(pageId, reg);
      return () => {
        if (rows.get(pageId) === reg) rows.delete(pageId);
      };
    },
    setTree: (view) => {
      tree = view;
    },
    rowProps: (pageId: string) => ({
      // Capture phase, never claiming: every press on a row (or its chevron) is noted here first.
      onStartShouldSetResponderCapture: (e: any) => {
        if (drag) return false;
        cancelPress();
        const mouse = pressIsMouse();
        const x = Number(e.nativeEvent?.pageX ?? 0);
        const y = Number(e.nativeEvent?.pageY ?? 0);
        const p: NonNullable<typeof press> = { id: pageId, mouse, x, y, timer: null };
        press = p;
        // Touch: a long press lifts the page; the next move drags it.
        if (!mouse && pageId && getPage(pageId)?.parentBlockId) {
          p.timer = setTimeout(() => {
            p.timer = null;
            if (press === p && !drag) start(pageId, false, p.x, p.y);
          }, LONG_PRESS_MS);
        }
        return false;
      },
    }),
    pressOut: () => {
      // Released (or scrolled away) before the drag took over: a lifted page goes back. Web: the touch's own
      // end decides (see touchEnded) – a long press there also ends the row's press (context menu event).
      if (!drag) cancelPress();
      else if (!drag.granted && Platform.OS !== 'web') end(false);
    },
    swallowPress: () => Date.now() < swallowUntil,
    setOverlay: (f) => {
      overlay = f;
    },
    unfold: (pageId) => rows.get(pageId)?.setOpen(true),
    announce: (msg) => {
      setters.setAnnouncement(msg);
      if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(msg);
    },
  };

  const pan = PanResponder.create({
    onStartShouldSetPanResponderCapture: () => false,
    onMoveShouldSetPanResponderCapture: (_e, g) => {
      if (drag) {
        // Touch: the first move after the long press takes the gesture over from the row.
        const claim = !drag.mouse || pressStartedIn(tree);
        if (claim) drag.granted = true; // before the row's press ends (web ends it before granting)
        return claim;
      }
      const p = press;
      if (!p) return false;
      const moved = Math.abs(g.dx) + Math.abs(g.dy);
      if (!p.mouse) {
        // Moving before the long press fired: the list scrolls instead.
        if (moved > TOUCH_SLOP) cancelPress();
        return false;
      }
      if (moved <= MOUSE_SLOP || mouseReleased() || !pressStartedIn(tree)) return false;
      // The root page stays where it is.
      if (!getPage(p.id)?.parentBlockId) return false;
      start(p.id, true, p.x, p.y);
      drag!.granted = true;
      return true;
    },
    onPanResponderGrant: (_e, g) => {
      if (!drag) return;
      drag.granted = true;
      pointer = { x: g.moveX || pointer.x, y: g.moveY || pointer.y };
      update();
    },
    onPanResponderMove: (_e, g) => {
      if (!drag) return;
      if (drag.mouse && mouseReleased()) return end(true); // the mouseup was missed: drop here
      pointer = { x: g.moveX, y: g.moveY };
      update();
      autoScroll();
    },
    onPanResponderRelease: () => end(true),
    onPanResponderTerminate: () => end(false),
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
  });

  return {
    api,
    pan,
    end,
    isDragging: () => !!drag,
    /** Web: a finger lifted before the lifted page was dragged. */
    touchEnded: () => {
      if (drag && !drag.granted) end(false);
      else if (!drag) cancelPress();
    },
    onScroll: (y: number) => {
      scrollY = y;
      // A swipe that scrolls the list is not a long press.
      if (press && !drag) cancelPress();
    },
    onContentSize: (h: number) => {
      contentH = h;
    },
    setScrollView: (v: any) => {
      scrollView = v;
    },
    editorTarget: {
      begin: (accepts) => {
        if (drag) return;
        const dr: Drag = {
          id: '', mouse: true, rows: null, treeTop: 0, treeLeft: 0, treeWidth: 0, scrollAt: 0, drop: null, valid: new Map(),
          startY: 0, edgeTop: false, edgeBottom: false, unfoldFor: '', unfoldTimer: null, granted: true, accepts,
        };
        drag = dr;
        pointer = { x: -1, y: -1 };
        measure(dr);
      },
      at: (x, y) => {
        if (!drag?.accepts) return null;
        pointer = { x, y };
        update();
        return drag.drop?.kind === 'onto' ? drag.drop.pageId : null;
      },
      end: () => {
        if (!drag?.accepts) return;
        stopUnfold(drag);
        drag = null;
        overlay?.(null);
      },
    } as EditorDropTarget,
  };
}

/**
 * Drag and drop for one sidebar's page tree. Give the ScrollView `scrollProps` (with its ref), wrap the tree in
 * `<Provider value={value}>` and spread `panHandlers` on the tree's container.
 */
export function usePageTreeDrag() {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const [ctl] = useState(() => createTreeDrag({ setDraggingId, setScrollEnabled, setAnnouncement }));

  // Web: Esc cancels; while a touch drag is on, the page neither scrolls nor opens a context menu.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !ctl.isDragging()) return;
      e.preventDefault();
      e.stopPropagation();
      ctl.end(false);
    };
    const block = (e: Event) => {
      if (ctl.isDragging() && e.cancelable) e.preventDefault();
    };
    const touchEnded = () => ctl.touchEnded();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('touchmove', block, { passive: false, capture: true });
    window.addEventListener('contextmenu', block, true);
    window.addEventListener('touchend', touchEnded, true);
    window.addEventListener('touchcancel', touchEnded, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('touchend', touchEnded, true);
      window.removeEventListener('touchcancel', touchEnded, true);
      window.removeEventListener('touchmove', block, { capture: true } as any);
      window.removeEventListener('contextmenu', block, true);
    };
  }, [ctl]);
  useEffect(() => () => ctl.end(false), [ctl]);
  // The editor can drop blocks onto this tree's pages while it is on screen.
  useEffect(() => {
    editorDropTarget = ctl.editorTarget;
    return () => {
      if (editorDropTarget === ctl.editorTarget) editorDropTarget = null;
    };
  }, [ctl]);

  const value = useMemo(() => ({ api: ctl.api, draggingId }), [ctl, draggingId]);
  const Provider = TreeDragContext.Provider;
  return {
    value,
    Provider,
    panHandlers: ctl.pan.panHandlers,
    announcement,
    scrollProps: {
      ref: ctl.setScrollView,
      scrollEnabled,
      scrollEventThrottle: 16,
      onScroll: (e: any) => ctl.onScroll(e.nativeEvent.contentOffset.y),
      onContentSizeChange: (_w: number, h: number) => ctl.onContentSize(h),
    },
  };
}

/** What a screen reader hears after a page was moved. */
export function movedMessage(pageId: string, parentId: string, oldParentId: string): string {
  const title = (id: string) => `“${getPage(id)?.title || 'Untitled'}”`;
  return parentId === oldParentId ? `Moved ${title(pageId)}` : `${title(pageId)} is now in ${title(parentId)}`;
}

/** The page the page's owner block is in (its parent), or ''. */
export function parentOf(pageId: string): string {
  return getBlock(getPage(pageId)?.parentBlockId ?? '')?.pageId ?? '';
}

/** What's drawn over the tree while dragging: the outlined target, the insertion line and the dragged page. */
export function TreeDragOverlay() {
  const t = useTheme();
  const k = useIconScale();
  const { api } = useTreeDrag();
  const [o, setO] = useState<Overlay>(null);
  useEffect(() => {
    api?.setOverlay(setO);
    return () => api?.setOverlay(null);
  }, [api]);
  if (!o) return null;
  const { drop, target } = o;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
      {target && (
        <View
          style={{
            position: 'absolute', left: 0, right: 0, top: target.top, height: target.height,
            borderRadius: 6, borderWidth: 2, borderColor: t.accent,
          }}
        />
      )}
      {drop?.kind === 'between' && (
        <View style={{ position: 'absolute', left: TREE_PAD - 4 + drop.depth * TREE_INDENT, right: 4, top: drop.lineY - 4, height: 8, flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, borderWidth: 2, borderColor: t.accent }} />
          <View style={{ flex: 1, height: 2, backgroundColor: t.accent }} />
        </View>
      )}
      {!!o.pageId && <View
        style={{
          position: 'absolute', left: o.ghostLeft, top: o.ghostTop, maxWidth: o.ghostWidth,
          flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6,
          backgroundColor: t.card, borderWidth: 1, borderColor: t.popoverBorder, opacity: 0.92,
          shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 4,
        }}
      >
        <PageIcon size={Math.round(16 * k)} color={t.muted} />
        <GhostTitle pageId={o.pageId} />
      </View>}
    </View>
  );
}

function GhostTitle({ pageId }: { pageId: string }) {
  const t = useTheme();
  return (
    <Text numberOfLines={1} style={{ color: t.text, fontSize: 14, flexShrink: 1 }}>
      {getPage(pageId)?.title || 'Untitled'}
    </Text>
  );
}
