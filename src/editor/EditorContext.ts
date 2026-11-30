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
};

export const EditorContext = createContext<EditorApi>(null as any);
export const useEditor = () => useContext(EditorContext);
