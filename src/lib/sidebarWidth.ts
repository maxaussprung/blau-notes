/**
 * Width of the sidebar in the wide layout. The user drags its right edge (src/ui/SidebarResizer.tsx); the chosen
 * width is kept per device in the local store (`sidebarWidth`, never synced – screens differ). What is shown is
 * always clamped to the window, so a narrower window never squeezes the page; the stored choice stays as it was
 * and comes back when the window is wide again.
 */
export const SIDEBAR_DEFAULT = 260;
/** Narrowest: the tree, the space switcher with its star and the bottom rows still fit. */
export const SIDEBAR_MIN = 240;
/** Widest, whatever the window. */
export const SIDEBAR_MAX = 480;
/** Room the page always keeps next to the sidebar. */
export const PAGE_MIN = 560;
/** Arrow keys on the focused edge move it by this much (Shift: by SIDEBAR_BIG_STEP). */
const SIDEBAR_STEP = 16;
const SIDEBAR_BIG_STEP = 64;

/** The widest the sidebar may be in a window this wide (never below SIDEBAR_MIN). */
export function maxSidebarWidth(windowWidth: number): number {
  return Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.floor(windowWidth - PAGE_MIN)));
}

/** A stored or dragged width as shown in this window: whole pixels between the minimum and the window's maximum. */
export function clampSidebarWidth(width: unknown, windowWidth: number): number {
  const w = typeof width === 'number' && Number.isFinite(width) ? Math.round(width) : SIDEBAR_DEFAULT;
  return Math.min(maxSidebarWidth(windowWidth), Math.max(SIDEBAR_MIN, w));
}

/** The width after a key on the focused edge, or undefined when the key doesn't resize. */
export function keyedSidebarWidth(width: number, key: string, shift: boolean, windowWidth: number): number | undefined {
  const step = shift ? SIDEBAR_BIG_STEP : SIDEBAR_STEP;
  let next: number;
  if (key === 'ArrowLeft') next = width - step;
  else if (key === 'ArrowRight') next = width + step;
  else if (key === 'Home') next = SIDEBAR_MIN;
  else if (key === 'End') next = SIDEBAR_MAX;
  else return undefined;
  return clampSidebarWidth(next, windowWidth);
}
