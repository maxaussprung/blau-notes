/**
 * Where a floating dropdown (src/editor/Floating.tsx) goes: under its anchor, or above it when it doesn't fit below
 * and there is more room above, capped to the visible part of the page.
 *
 * The first frame (nothing measured yet) draws the menu hidden, to measure it. Both frames are one wrapper view with
 * the same children, so a field in the menu is mounted once – and on native the wrapper is never flattened away
 * (`collapsable: false`): if only the hidden one (opacity 0) were a real view, the menu's views would move to another
 * parent when it is placed, and iOS would take the focus from its search field, closing the link menu at once.
 */
import type { ViewStyle } from 'react-native';

/** Space between the anchor and the menu, and kept free at the edge of the visible page. */
export const GAP = 4;
export const EDGE = 8;
/** A menu is never squeezed below this (it then scrolls inside). */
export const MIN_HEIGHT = 96;

/** Where the anchor is, in the layer's coordinates, and the visible part of the page. */
export type Box = { ax: number; ay: number; aw: number; ah: number; top: number; bottom: number; hostW: number; hostH: number };

export type FrameOptions = { align?: 'left' | 'right'; dx?: number; width?: number; minWidth?: number };

export type Frame = {
  /** 'measuring' (hidden, first frame), 'down' or 'up'. */
  state: 'measuring' | 'down' | 'up';
  style: ViewStyle;
  pointerEvents: 'none' | 'box-none';
  collapsable: false;
  /** Cap of the menu's height; undefined while measuring. */
  maxHeight: number | undefined;
};

/** The wrapper of a menu: `box` is the measured anchor (null before), `natural` the menu's own height (0 before). */
export function floatFrame(box: Box | null, natural: number, p: FrameOptions): Frame {
  if (!box || !natural) {
    return {
      state: 'measuring',
      style: { position: 'absolute', left: 0, top: 0, opacity: 0, width: p.width },
      pointerEvents: 'none',
      collapsable: false,
      maxHeight: undefined,
    };
  }
  const below = box.bottom - (box.ay + box.ah) - GAP - EDGE;
  const above = box.ay - box.top - GAP - EDGE;
  // Below unless it doesn't fit there and there is more room above.
  const up = natural > below && above > below;
  const width = p.width ? Math.min(p.width, box.hostW) : undefined;
  const horizontal =
    p.align === 'right'
      ? { right: Math.max(0, box.hostW - (box.ax + box.aw)) }
      : { left: Math.max(0, Math.min(box.ax + (p.dx ?? 0), box.hostW - (width ?? p.minWidth ?? 0))) };
  const vertical = up ? { bottom: box.hostH - box.ay + GAP } : { top: box.ay + box.ah + GAP };
  return {
    state: up ? 'up' : 'down',
    style: { position: 'absolute', width, maxWidth: box.hostW, ...horizontal, ...vertical },
    pointerEvents: 'box-none',
    collapsable: false,
    maxHeight: Math.max(MIN_HEIGHT, up ? above : below),
  };
}
