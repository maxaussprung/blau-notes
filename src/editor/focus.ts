/**
 * Keyboard focus helpers for the editor's dialogs and menus (web; no-ops elsewhere).
 * react-native-web's Modal returns focus to whatever was focused when its trap mounted – with an
 * autoFocus field inside that is the field itself, so focus fell to <body> on close: the editor
 * puts it back itself (PageEditor's restoreFocus, LinkDialog's cancel, SelectionBar's onRefocus).
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';

const web = Platform.OS === 'web' && typeof document !== 'undefined';

/** Elements Tab can reach, in document order. */
export function tabbables(root: ParentNode = document): HTMLElement[] {
  if (!web) return [];
  const els = root.querySelectorAll<HTMLElement>('a[href], button, input, textarea, select, [tabindex]');
  return Array.from(els).filter(
    (el) => el.tabIndex >= 0 && !(el as any).disabled && el.getAttribute('aria-hidden') !== 'true' && el.getClientRects().length > 0,
  );
}

/** The next (or previous) tab stop outside `from` – Tab when focus sits in a hidden helper field. */
export function tabFrom(from: Element, back: boolean, skip?: Element | null): HTMLElement | null {
  const list = tabbables().filter((el) => el !== skip && !from.contains(el) && !el.contains(from));
  if (back) {
    for (let i = list.length - 1; i >= 0; i--) if (from.compareDocumentPosition(list[i]) & Node.DOCUMENT_POSITION_PRECEDING) return list[i];
    return null;
  }
  return list.find((el) => from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) ?? null;
}

/**
 * Run `fn` once no modal is on screen any more. A closing react-native-web Modal keeps trapping
 * focus while it fades out, so focus moved back to the page before that would be pulled back in.
 */
export function afterModalsClose(fn: () => void) {
  if (!web) return void fn();
  const start = Date.now();
  const tick = () => {
    if (document.querySelector('[aria-modal="true"]') && Date.now() - start < 1500) return void setTimeout(tick, 16);
    fn();
  };
  setTimeout(tick, 0);
}

/** Focus `get()` once the dialog has mounted (and again after its open animation, if focus slipped). */
export function useFocusOnOpen(open: boolean, get: () => HTMLElement | null | undefined, deps: unknown[] = []) {
  useEffect(() => {
    if (!web || !open) return;
    const timers = [0, 60, 200].map((ms) =>
      setTimeout(() => {
        const el = get();
        if (el && document.activeElement !== el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ...deps]);
}

/** Space activates (Enter already does for every react-native-web Pressable). */
export function spaceActivates(fn: () => void): { onKeyDown?: (e: any) => void } {
  if (!web) return {};
  return {
    onKeyDown: (e: any) => {
      if (e.key !== ' ' || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      fn();
    },
  };
}

/**
 * Arrow keys move between `[role="menuitem"]`s inside `root()` (wrapping), Home / End jump to the
 * first / last one, Esc calls `onEscape` (on keydown: react-native-web's own Esc-on-keyup didn't
 * always reach the menu). Focuses the first item when the menu opens.
 */
export function useMenuKeys(open: boolean, root: () => HTMLElement | null | undefined, onEscape: () => void, deps: unknown[] = []) {
  useEffect(() => {
    if (!web || !open) return;
    const onEscapeRef = onEscape;
    const items = () => Array.from(root()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const first = () => {
      const r = root();
      if (r && r.contains(document.activeElement)) return;
      const el = items()[0] ?? tabbables(r ?? document)[0];
      el?.focus({ preventScroll: true });
    };
    const timers = [0, 60, 200].map((ms) => setTimeout(first, ms));
    const onKey = (e: KeyboardEvent) => {
      const r = root();
      if (!r || !r.contains(document.activeElement)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        return onEscapeRef();
      }
      const list = items();
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      let next = -1;
      if (e.key === 'ArrowDown') next = i < 0 ? 0 : (i + 1) % list.length;
      else if (e.key === 'ArrowUp') next = i < 0 ? list.length - 1 : (i - 1 + list.length) % list.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = list.length - 1;
      if (next < 0) return;
      e.preventDefault();
      e.stopPropagation();
      list[next].focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      timers.forEach(clearTimeout);
      document.removeEventListener('keydown', onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ...deps]);
}
