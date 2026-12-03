import { isDesktopApp } from './openUrl';

/**
 * Desktop app (Tauri) only: native window chrome and feel. The browser web version and phones
 * never run any of this.
 */

/** macOS desktop app: the title bar is an overlay, the traffic lights sit in the sidebar. */
export const isMacDesktopApp = isDesktopApp && /Mac/.test(navigator.userAgent);

/** Height of the top strip that stays clear of the traffic lights and drags the window. */
export const TITLE_BAR_HEIGHT = 46;
/** Width kept free on the left for the traffic lights when the sidebar is hidden. */
export const TRAFFIC_LIGHTS_WIDTH = 78;

/** Spread onto a View/Pressable to set data-* attributes on web (RN's types lack `dataSet`). */
export const webData = (dataSet: Record<string, string> | undefined) => (dataSet ? ({ dataSet } as object) : {});

/** dataSet for a View that drags the window (only clicks on the View itself, not its children). */
export const dragRegion = isMacDesktopApp ? { tauriDragRegion: '' } : undefined;

/** dataSet for block text: stays selectable, with a text cursor. */
export const selectableText = isDesktopApp ? { selectable: '' } : undefined;

/** dataSet for UI chrome (sidebar, header): no text selection. */
export const chrome = isDesktopApp ? { chrome: '' } : undefined;

const CSS = `
html, body { overscroll-behavior: none; }
/* Arrow cursor like native apps; inline cursors (drag handle, resize) still win. */
body *:not(input, textarea, [contenteditable], [style*="cursor"], [data-selectable], [data-selectable] *) {
  cursor: default !important;
}
[data-selectable], [data-selectable] * { cursor: text !important; }
/* No text selection on chrome; block text and fields stay selectable. */
[data-chrome], [role="button"] { -webkit-user-select: none; user-select: none; }
[data-selectable], input, textarea, [contenteditable] { -webkit-user-select: text; user-select: text; }
`;

const TEXT_TARGET = 'input, textarea, [contenteditable]:not([contenteditable="false"]), [data-selectable]';

/** Native-feel CSS and no browser context menu on chrome. Call once at startup. */
export function installDesktopFeel() {
  if (!isDesktopApp) return;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  document.addEventListener('contextmenu', (e) => {
    const target = e.target as Element | null;
    // Keep it for text (copy/paste/spellcheck) and for a selection made anywhere.
    if (target?.closest?.(TEXT_TARGET) || !window.getSelection()?.isCollapsed) return;
    e.preventDefault();
  });
  // Edit → Undo / Redo: the open editor's history, else the focused field's own undo.
  onMenuAction((action) => {
    if (action !== 'undo' && action !== 'redo') return;
    if (historyMenuHandler) historyMenuHandler(action);
    else document.execCommand(action);
  });
}

let historyMenuHandler: ((dir: 'undo' | 'redo') => void) | null = null;

/** The editor takes over Edit → Undo / Redo while it's open; returns the release. */
export function setHistoryMenuHandler(handler: (dir: 'undo' | 'redo') => void): () => void {
  historyMenuHandler = handler;
  return () => {
    if (historyMenuHandler === handler) historyMenuHandler = null;
  };
}

export type MenuAction = 'new-page' | 'feedback' | 'settings' | 'shortcuts' | 'undo' | 'redo' | 'check-updates';

/** Calls `handler` for the app items of the native menu (built in src-tauri/src/lib.rs). */
export function onMenuAction(handler: (action: MenuAction) => void): () => void {
  const event = isDesktopApp ? (window as any).__TAURI__?.event : undefined;
  if (!event?.listen) return () => {};
  const unlisten = event.listen('menu', (e: { payload: MenuAction }) => handler(e.payload));
  return () => {
    unlisten.then((u: () => void) => u()).catch(() => {});
  };
}
