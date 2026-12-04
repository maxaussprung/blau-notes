import { createContext, useContext } from 'react';
import { FocusRequest } from './editor';
import type { LinkTarget } from './LinkPicker';

export type EditorApi = {
  pageId: string;
  focus: FocusRequest | null;
  /** Latest focused block id (not stale inside timers). */
  getFocusId: () => string | undefined;
  /** Latest focus request (not stale inside timers or event handlers of a block that just lost focus). */
  getFocus: () => FocusRequest | null;
  setFocus: (f: FocusRequest | null) => void;
  openMenu: (blockId: string) => void;
  /** ⌘/Ctrl+K link dropdown (under the target block): link the target's selection to a URL or a page. */
  openLink: (target: LinkTarget) => void;
  /** "Link…" from the block menu / phone toolbar: the block's last selection. */
  openBlockLink: (blockId: string) => void;
  /** Short toast at the top of the editor. */
  notify: (message: string) => void;
  /** Blocks currently showing hover affordances (desktop). */
  isWide: boolean;

  // ---- multi-select ----
  selected: string[];
  /** Phone: tap blocks to toggle them. */
  selecting: boolean;
  setSelecting: (on: boolean) => void;
  selectBlock: (id: string, how: 'only' | 'toggle' | 'range') => void;
  /** Esc while typing: stop editing and select that block. */
  selectEditingBlock: (id: string) => void;
  /** Click on a drag handle: Shift = range, Cmd/Ctrl = toggle, plain = block menu. */
  handleTap: (id: string) => void;

  // ---- drag & drop ----
  /** Phone: handles shown on every block until "Done". */
  reorderMode: boolean;
  setReorderMode: (on: boolean) => void;
  /** Blocks being dragged right now (dimmed), or null. */
  dragGroup: string[] | null;
  /** Rows register their view so their real position can be measured when a drag starts. */
  registerRow: (id: string, view: any | null) => void;
  /** Native: onLayout reports position changes reliably, so it is the source of truth there. */
  registerLayout: (id: string, y: number, height: number) => void;
  /** startPageY: pointer position in the window where the drag started. */
  beginDrag: (id: string, startPageY: number) => void;
  /** dy: pointer movement since start; pageY: pointer position in the window (for auto-scroll). */
  moveDrag: (dy: number, pageY: number, pageX?: number) => void;
  endDrag: (commit: boolean) => void;
};

export const EditorContext = createContext<EditorApi>(null as any);
export const useEditor = () => useContext(EditorContext);
