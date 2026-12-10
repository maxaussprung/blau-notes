/**
 * Which notebook a window shows (src/data/notebooks.ts), and the desktop app's window per notebook.
 *
 * Web and desktop: a window (tab) remembers its notebook in sessionStorage, so a reload stays in it; a new window
 * opened for a notebook names it in its address (`/?notebook=<id>`). Switching in the same window saves and loads
 * the page again – a clean start: one notebook, one store, one undo history per page.
 * Desktop app: "Open in new window" opens a window labelled `nb-<id>` (or brings it to the front) whose title is the
 * notebook's name; each window has its own store, undo and saving (src-tauri/capabilities/default.json allows them).
 */
import { Platform } from 'react-native';
import { isDesktopApp } from './openUrl';

const WINDOW_KEY = 'notit-window-notebook';
const web = Platform.OS === 'web' && typeof window !== 'undefined';
const tauri = () => (web ? (window as any).__TAURI__ : undefined);

/** The notebook named in the address this page was opened with (read before the router changes it). */
const askedFor: string | null = web ? new URLSearchParams(window.location?.search ?? '').get('notebook') : null;

function session(): globalThis.Storage | null {
  try {
    return web && typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** The notebooks this window would like to show, most wanted first (see chooseNotebook()). */
export function wantedByWindow(): (string | null)[] {
  return [askedFor, session()?.getItem(WINDOW_KEY) ?? null];
}

export function setWindowNotebook(id: string) {
  try {
    session()?.setItem(WINDOW_KEY, id);
  } catch {
    // storage blocked: the window falls back to the notebook opened last
  }
}

let remount: ((id: string) => void) | null = null;
/** Native: how the app loads again in place (set by app/_layout.tsx). */
export function onReloadInto(fn: (id: string) => void) {
  remount = fn;
}

/** Loads the app again showing notebook `id` (web and desktop: reloads the page at its start). */
export function reloadInto(id: string) {
  setWindowNotebook(id);
  if (web) window.location.assign('/');
  else remount?.(id);
}

/** Desktop app: the window's title is its notebook's name. */
export function setWindowTitle(title: string) {
  const win = tauri()?.window?.getCurrentWindow?.();
  if (win?.setTitle) Promise.resolve(win.setTitle(title)).catch(() => {});
}

/** The desktop app can open a window per notebook. */
export const canOpenWindows = isDesktopApp && !!(web && (window as any).__TAURI__?.webviewWindow?.WebviewWindow);

const labelOf = (id: string) => `nb-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

/** Desktop app: shows notebook `id` in its own window – brings it to the front, or opens a new one. */
export async function openNotebookWindow(id: string, name: string): Promise<void> {
  const t = tauri();
  if (!t?.webviewWindow?.WebviewWindow) return;
  const label = labelOf(id);
  const existing = await t.window?.Window?.getByLabel?.(label);
  if (existing) {
    await existing.unminimize?.().catch(() => {});
    await existing.show?.().catch(() => {});
    await existing.setFocus?.();
    return;
  }
  const mac = /Mac/.test(navigator.userAgent);
  // Like the first window (src-tauri/tauri.conf.json, tauri.macos.conf.json).
  const w = new t.webviewWindow.WebviewWindow(label, {
    url: `/?notebook=${encodeURIComponent(id)}`,
    title: name,
    width: 1200,
    height: 800,
    minWidth: 420,
    minHeight: 500,
    ...(mac ? { titleBarStyle: 'overlay', hiddenTitle: true, trafficLightPosition: { x: 18, y: 23 } } : {}),
  });
  await new Promise<void>((resolve, reject) => {
    w.once('tauri://created', () => resolve());
    w.once('tauri://error', (e: { payload: unknown }) => reject(new Error(String(e.payload))));
  });
}

/**
 * Where this device keeps the notes, for Settings → Danger zone. Desktop: the web view's data folder (asked from the
 * app, so it is the real path); web: the browser's storage. `folder` is what "Show in Finder / Explorer" opens.
 */
export async function storageFolder(): Promise<string | null> {
  const t = tauri();
  if (!isDesktopApp || !t?.path) return null;
  try {
    const ua = navigator.userAgent;
    if (/Mac/.test(ua)) {
      const id = await t.app.getIdentifier();
      return await t.path.join(await t.path.homeDir(), 'Library', 'WebKit', id);
    }
    const dir = await t.path.appLocalDataDir();
    return /Windows/.test(ua) ? await t.path.join(dir, 'EBWebView') : dir;
  } catch {
    return null;
  }
}

/** Desktop app: shows the folder in Finder / Explorer / the file manager. */
export async function revealFolder(path: string): Promise<boolean> {
  const opener = tauri()?.opener;
  if (!opener?.revealItemInDir) return false;
  try {
    await opener.revealItemInDir(path);
    return true;
  } catch {
    return false;
  }
}
