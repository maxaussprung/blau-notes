/**
 * Phone (native): one view of the page is kept visible above the keyboard and the edit toolbar – the
 * `/` menu, the page picker, the link dropdown, the table cell being edited. The view registers itself
 * while it is open; PageEditor scrolls it into view when it appears, when it changes size (filtering)
 * and when the room above the keyboard changes. Web: nothing to do (the browser scrolls to the caret).
 */
import { type RefObject, useEffect } from 'react';
import { Platform } from 'react-native';

/** `around`: a bigger view (the table of a cell) that is shown as well as far as there is room. */
type Kept = { view: any; around?: any };

let kept: Kept | null = null;
let run: (() => void) | null = null;

/** The view to keep visible right now, if any. */
export const keptView = () => kept;

/** PageEditor: how to scroll the kept view into sight. Returns the release. */
export function setKeepVisibleRunner(fn: () => void) {
  run = fn;
  return () => {
    if (run === fn) run = null;
  };
}

/** The kept view appeared or changed size: look again (pass as `onLayout`). */
export const recheckVisible = Platform.OS === 'web' ? undefined : () => run?.();

/** Keep `ref`'s view visible while `on` (and, as far as it fits, the view of `around`). */
export function useKeepVisible(ref: RefObject<any>, on: boolean, around?: RefObject<any>) {
  useEffect(() => {
    if (!on || Platform.OS === 'web') return;
    const mine: Kept = { view: ref.current, around: around?.current };
    kept = mine;
    run?.();
    return () => {
      if (kept === mine) kept = null;
    };
  }, [ref, on, around]);
}
