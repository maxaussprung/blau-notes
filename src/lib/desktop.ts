import { Platform } from 'react-native';
import { isDesktopApp } from './openUrl';

/**
 * Desktop app (Tauri): native window chrome and feel. Phones never run any of this; the browser web
 * version only shares the mouse pointer rules (installCursorStyles).
 */

/** macOS desktop app: the title bar is an overlay, the traffic lights sit in the sidebar. */
export const isMacDesktopApp = isDesktopApp && /Mac/.test(navigator.userAgent);

/**
 * The desktop app has its native menu (NATIVE_MENU in src-tauri/src/lib.rs – keep both the same): macOS (system
 * menu bar) and Linux. Windows has none, so no menu bar shows under the title bar; there the page handles the
 * menu's shortcuts itself (src/lib/globalKeys.ts) and Settings has "Check for updates".
 */
export const hasNativeMenu = isDesktopApp && !/Windows/.test(navigator.userAgent);

/** Height of the top strip that stays clear of the traffic lights and drags the window. */
export const TITLE_BAR_HEIGHT = 46;
/** Width kept free on the left for the traffic lights when the sidebar is hidden. */
export const TRAFFIC_LIGHTS_WIDTH = 78;

/** Spread onto a View/Pressable to set data-* attributes on web (RN's types lack `dataSet`). */
export const webData = (dataSet: Record<string, string> | undefined) => (dataSet ? ({ dataSet } as object) : {});

/** dataSet for a View that drags the window (only clicks on the View itself, not its children). */
export const dragRegion = isMacDesktopApp ? { tauriDragRegion: '' } : undefined;

/** dataSet for block text: a text cursor (web and desktop), and stays selectable in the desktop app. */
export const selectableText = Platform.OS === 'web' ? { selectable: '' } : undefined;

/** dataSet for UI chrome (sidebar, header): no text selection. */
export const chrome = isDesktopApp ? { chrome: '' } : undefined;

/**
 * Mouse pointers, web and desktop app alike: a hand over buttons and links, an I-beam over block
 * text and fields, the arrow everywhere else (not an I-beam over every label, as a browser shows).
 * Everything inherits its parent's pointer at zero specificity, so react-native-web's
 * `cursor: pointer` on Pressables wins and reaches their children, and inline cursors (drag
 * handle, image resize) win too. Block text sits inside a Pressable (tap to edit), hence the doubled
 * attribute: it beats that Pressable's class; links inside it set their own pointer.
 */
const CURSOR_CSS = `
body { cursor: default; }
:where(body *:not(input, textarea, [contenteditable]:not([contenteditable="false"]))) { cursor: inherit; }
[data-selectable][data-selectable] { cursor: text; }
`;

const CSS = `
html, body { overscroll-behavior: none; }
/* No text selection on chrome; block text and fields stay selectable. */
[data-chrome], [role="button"] { -webkit-user-select: none; user-select: none; }
[data-selectable], input, textarea, [contenteditable] { -webkit-user-select: text; user-select: text; }
`;

/** Mouse pointer rules (web and desktop app). Call once at startup. */
export function installCursorStyles() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const style = document.createElement('style');
  style.textContent = CURSOR_CSS;
  document.head.appendChild(style);
}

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

/**
 * Calls `handler` for the app items of the native menu (built in src-tauri/src/lib.rs). Each notebook can have its
 * own window: the menu's events go to the window in front only, so this listens to this window's events.
 */
export function onMenuAction(handler: (action: MenuAction) => void): () => void {
  const win = isDesktopApp ? (window as any).__TAURI__?.window?.getCurrentWindow?.() : undefined;
  if (!win?.listen) return () => {};
  const unlisten = win.listen('menu', (e: { payload: MenuAction }) => handler(e.payload));
  return () => {
    unlisten.then((u: () => void) => u()).catch(() => {});
  };
}
