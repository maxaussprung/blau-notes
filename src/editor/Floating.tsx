/**
 * Dropdowns that hang under a block or selection (the `/` menu, the page picker, ⌘K link, Move to…, the code
 * language list, the table cell picker) float over the page: the blocks below never move.
 *
 * PageEditor owns a FloatStore and draws a FloatingLayer as the last child of the page content, above every block
 * (also the "Add a block" area). A FloatingMenu, rendered where its menu used to be, hands its content to that layer,
 * which places it under its anchor (a block, a cell) – or above it when there is not enough room below in the visible
 * part of the page (above the on-screen keyboard and the toolbar on the phone). Its height is capped to that room and
 * the menu scrolls inside, so it never leaves the screen and never covers the line being typed. The layer scrolls
 * with the page, so menus follow their block; it re-measures on scroll, resize and keyboard changes.
 * Web and native share all of it (web measures the DOM, native measureInWindow); without a layer (outside the page
 * editor) a menu renders in place.
 */
import React, { createContext, ReactNode, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Dimensions, Keyboard, Platform, ScrollView, View } from 'react-native';
import { webData } from '@/lib/desktop';
import { useTheme } from '@/ui/theme';
import { useKeepVisible } from './keepVisible';

const web = Platform.OS === 'web' && typeof document !== 'undefined';

/** Space between the anchor and the menu, and kept free at the edge of the visible page. */
const GAP = 4;
const EDGE = 8;
/** A menu is never squeezed below this (it then scrolls inside). */
const MIN_HEIGHT = 96;

/** The anchor's view right now (native: a view, web: its element); null when gone. */
export type Anchor = () => any;

export type FloatingMenuProps = {
  anchor: Anchor;
  /** Hang from the anchor's left edge (+ `dx`) or its right edge. */
  align?: 'left' | 'right';
  dx?: number;
  /** Fixed width (clamped to the page); omitted: as wide as the content. */
  width?: number;
  minWidth?: number;
  /** Keep the anchor in view while the menu is open (native: above the keyboard; web: scrolled into view once). */
  keep?: boolean;
  /** The menu's box (for "press outside closes" checks). */
  boxRef?: React.Ref<any>;
  /** Extra data-* attributes on the box (web). */
  dataSet?: Record<string, string>;
  /** Accessibility props for the box. */
  boxProps?: object;
  children: ReactNode;
};

/** Window y range of the visible page. */
type Visible = { top: number; bottom: number };

export type FloatStore = {
  entries: () => [string, FloatingMenuProps][];
  set: (id: string, p: FloatingMenuProps) => void;
  remove: (id: string) => void;
  subscribe: (fn: () => void) => () => void;
  /** The page scrolled, resized or the keyboard moved: menus measure again. */
  changed: () => void;
  onChanged: (fn: () => void) => () => void;
  visible: () => Visible;
  attach: (scroll: () => any, rect: () => { top: number; height: number } | null) => void;
};

/** PageEditor's store; `attach` tells it the page's ScrollView and (native) its window rect. */
export function createFloatStore(): FloatStore {
  /** The page's ScrollView; native: its window rect, kept current by PageEditor (it shrinks with the keyboard and the toolbar). */
  // One object, not two `let`s: the native build drops the web-only read of the scroll view as dead code, and with it
  // a `let` declaration – but not the assignment in `attach`, which then crashes at start ("Property doesn't exist").
  const at: { scroller: () => any; viewport: () => { top: number; height: number } | null } = {
    scroller: () => null,
    viewport: () => null,
  };
  const map = new Map<string, FloatingMenuProps>();
  let snapshot: [string, FloatingMenuProps][] = [];
  const listeners = new Set<() => void>();
  const changeListeners = new Set<() => void>();
  const emit = () => {
    snapshot = [...map.entries()];
    listeners.forEach((l) => l());
  };
  return {
    entries: () => snapshot,
    set: (id, p) => {
      map.set(id, p);
      emit();
    },
    remove: (id) => {
      if (map.delete(id)) emit();
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    changed: () => changeListeners.forEach((l) => l()),
    onChanged: (fn) => {
      changeListeners.add(fn);
      return () => changeListeners.delete(fn);
    },
    visible: () => {
      if (web) {
        const vv = window.visualViewport;
        const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
        const node = at.scroller()?.getScrollableNode?.() as HTMLElement | undefined;
        const r = node?.getBoundingClientRect?.();
        return { top: Math.max(0, r?.top ?? 0), bottom: Math.min(bottom, r?.bottom ?? bottom) };
      }
      const v = at.viewport();
      if (v?.height) return { top: v.top, bottom: v.top + v.height };
      return { top: 0, bottom: Dimensions.get('window').height };
    },
    attach: (scroll, rect) => {
      at.scroller = scroll;
      at.viewport = rect;
    },
  };
}

const FloatContext = createContext<FloatStore | null>(null);
export const FloatProvider = FloatContext.Provider;

/**
 * A dropdown under (or above) `anchor`, drawn over the page. Its card (border, shadow) and the scrolling are
 * provided here; `children` are the rows.
 */
export function FloatingMenu(p: FloatingMenuProps) {
  const store = useContext(FloatContext);
  const id = useId();
  // Every render hands the latest content to the layer.
  useLayoutEffect(() => {
    store?.set(id, p);
  });
  useLayoutEffect(() => () => store?.remove(id), [store, id]);

  // Keep the anchor in view: native through ./keepVisible, web once when the menu opens.
  // (A layout effect: it runs before useKeepVisible's effect reads the ref.)
  const keepRef = useRef<any>(null);
  useLayoutEffect(() => {
    if (!p.keep) return;
    keepRef.current = p.anchor();
    if (web) (keepRef.current as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.keep]);
  useKeepVisible(keepRef, !!p.keep);

  if (store) return null;
  // Outside the page editor: in place, as before.
  return (
    <View style={{ marginTop: GAP }}>
      <MenuBox {...p} maxHeight={undefined} />
    </View>
  );
}

/** The layer the menus float in: the last child of the page content, covering all of it. */
export function FloatingLayer({ store }: { store: FloatStore }) {
  const entries = useSyncExternalStore(store.subscribe, store.entries, store.entries);
  const hostRef = useRef<any>(null);
  return (
    <View
      ref={hostRef}
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 10 }}
    >
      {entries.map(([id, p]) => (
        <Placed key={id} p={p} hostRef={hostRef} store={store} />
      ))}
    </View>
  );
}

/** Where the anchor is, in the layer's coordinates, and the visible part of the page. */
type Box = { ax: number; ay: number; aw: number; ah: number; top: number; bottom: number; hostW: number; hostH: number };

const same = (a: Box | null, b: Box) =>
  !!a && (Object.keys(b) as (keyof Box)[]).every((k) => Math.abs(a[k] - b[k]) < 0.5);

/** The window rect of a view: web sync, native through measureInWindow. */
function rectOf(v: any, then: (r: { x: number; y: number; w: number; h: number } | null) => void) {
  if (!v) return then(null);
  if (web) {
    const r = (v as HTMLElement).getBoundingClientRect?.();
    return then(r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null);
  }
  if (!v.measureInWindow) return then(null);
  v.measureInWindow((x: number, y: number, w: number, h: number) => then({ x, y, w, h }));
}

function Placed({ p, hostRef, store }: { p: FloatingMenuProps; hostRef: React.RefObject<any>; store: FloatStore }) {
  const [box, setBox] = useState<Box | null>(null);
  const [natural, setNatural] = useState(0);
  const latest = useRef({ p, box });
  useLayoutEffect(() => {
    latest.current = { p, box };
  });

  const measure = useCallback(() => {
    rectOf(latest.current.p.anchor(), (a) => {
      if (!a) return;
      rectOf(hostRef.current, (h) => {
        if (!h) return;
        const vis = store.visible();
        const next: Box = {
          ax: a.x - h.x, ay: a.y - h.y, aw: a.w, ah: a.h,
          top: vis.top - h.y, bottom: vis.bottom - h.y,
          hostW: h.w, hostH: h.h,
        };
        if (!same(latest.current.box, next)) setBox(next);
      });
    });
  }, [hostRef, store]);

  // On every render (the menu's content or its block changed) …
  useLayoutEffect(() => {
    measure();
  });
  // … and when the page scrolls or resizes, or the keyboard comes or goes.
  useEffect(() => {
    const off = store.onChanged(measure);
    if (web) {
      let frame = 0;
      const soon = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(measure);
      };
      window.addEventListener('scroll', soon, true);
      window.addEventListener('resize', soon);
      window.visualViewport?.addEventListener('resize', soon);
      return () => {
        off();
        cancelAnimationFrame(frame);
        window.removeEventListener('scroll', soon, true);
        window.removeEventListener('resize', soon);
        window.visualViewport?.removeEventListener('resize', soon);
      };
    }
    const subs = [
      Keyboard.addListener('keyboardDidShow', measure),
      Keyboard.addListener('keyboardDidHide', measure),
      Dimensions.addEventListener('change', measure),
    ];
    return () => {
      off();
      subs.forEach((s) => s.remove());
    };
  }, [measure, store]);

  if (!box || !natural) {
    // First frame: measured, not shown (the same tree as below, so its field isn't mounted twice).
    return (
      <View {...webData({ floatmenu: 'measuring' })} pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, opacity: 0, width: p.width }}>
        <MenuBox {...p} maxHeight={undefined} onNatural={setNatural} />
      </View>
    );
  }

  const below = box.bottom - (box.ay + box.ah) - GAP - EDGE;
  const above = box.ay - box.top - GAP - EDGE;
  // Below unless it doesn't fit there and there is more room above.
  const up = natural > below && above > below;
  const maxHeight = Math.max(MIN_HEIGHT, up ? above : below);
  const width = p.width ? Math.min(p.width, box.hostW) : undefined;
  const horizontal =
    p.align === 'right'
      ? { right: Math.max(0, box.hostW - (box.ax + box.aw)) }
      : { left: Math.max(0, Math.min(box.ax + (p.dx ?? 0), box.hostW - (width ?? p.minWidth ?? 0))) };
  const vertical = up ? { bottom: box.hostH - box.ay + GAP } : { top: box.ay + box.ah + GAP };

  return (
    <View
      {...webData({ floatmenu: up ? 'up' : 'down' })}
      pointerEvents="box-none"
      style={{ position: 'absolute', width, maxWidth: box.hostW, ...horizontal, ...vertical }}
    >
      <MenuBox {...p} maxHeight={maxHeight} onNatural={setNatural} />
    </View>
  );
}

/** The menu's card: border, shadow, rows in a scroll view capped at `maxHeight`. */
function MenuBox({ boxRef, dataSet, boxProps, minWidth, children, maxHeight, onNatural }: FloatingMenuProps & { maxHeight: number | undefined; onNatural?: (h: number) => void }) {
  const t = useTheme();
  const scrollRef = useRef<any>(null);
  // Web: the highlighted row (↑/↓) stays in sight when the menu scrolls inside.
  useLayoutEffect(() => {
    if (!web || maxHeight === undefined) return;
    const node = scrollRef.current?.getScrollableNode?.() as HTMLElement | undefined;
    const row = node?.querySelector?.('[data-menuactive]') as HTMLElement | null;
    if (!node || !row) return;
    const s = node.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.top < s.top) node.scrollTop -= s.top - r.top;
    else if (r.bottom > s.bottom) node.scrollTop += r.bottom - s.bottom;
  });
  return (
    <View
      ref={boxRef}
      {...webData({ ...(dataSet ?? {}), menubox: '' })}
      {...(boxProps ?? {})}
      // Web: a click in the menu must not take the focus from the field being edited (its own field may).
      {...({ onMouseDown: (e: any) => e.target?.tagName !== 'INPUT' && e.preventDefault() } as any)}
      style={{
        minWidth: minWidth,
        backgroundColor: t.card,
        borderWidth: 1,
        borderColor: t.border,
        borderRadius: 8,
        overflow: 'hidden',
        shadowColor: '#000',
        shadowOpacity: 0.12,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        elevation: 6,
      }}
    >
      <ScrollView
        ref={scrollRef}
        style={{ maxHeight: maxHeight === undefined ? undefined : maxHeight - 2 }}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator
      >
        <View style={{ paddingVertical: 4 }} onLayout={(e) => onNatural?.(Math.ceil(e.nativeEvent.layout.height) + 2)}>
          {children}
        </View>
      </ScrollView>
    </View>
  );
}
