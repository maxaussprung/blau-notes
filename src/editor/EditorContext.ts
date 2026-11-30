import { createContext, useContext } from 'react';
import { FocusRequest } from './editor';

export type EditorApi = {
  pageId: string;
  focus: FocusRequest | null;
  /** Latest focused block id (not stale inside timers). */
  getFocusId: () => string | undefined;
  setFocus: (f: FocusRequest | null) => void;
  openMenu: (blockId: string) => void;
  /** Blocks currently showing hover affordances (desktop). */
  isWide: boolean;

  // ---- drag & drop ----
  /** Phone: handles shown on every block until "Done". */
  reorderMode: boolean;
  setReorderMode: (on: boolean) => void;
  /** Blocks being dragged right now (dimmed), or null. */
  dragGroup: string[] | null;
  registerLayout: (id: string, y: number, height: number) => void;
  beginDrag: (id: string) => void;
  moveDrag: (dy: number) => void;
  endDrag: (commit: boolean) => void;
};

export const EditorContext = createContext<EditorApi>(null as any);
export const useEditor = () => useContext(EditorContext);
