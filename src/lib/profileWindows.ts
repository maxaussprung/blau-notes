/**
 * Which profile a window shows (src/data/profiles.ts), and the desktop app's window per profile.
 *
 * Web and desktop: a window (tab) remembers its profile in sessionStorage, so a reload stays in it; a new window
 * opened for a profile names it in its address (`/?profile=<id>`). Loading another profile into the same window
 * saves and loads the page again – a clean start: one profile, one store, one undo history per page.
 * Desktop app: a window is one profile. "Open" (Settings → Profile) opens a window labelled `profile-<id>` (or brings
 * the profile's window to the front) whose title is the profile's name; each window has its own store, undo, saving
 * and sync (src-tauri/capabilities/default.json allows them). The first window, `main`, reopens at the app's start
 * the windows that were open when it last quit.
 */
import { Platform } from 'react-native';
import { isDesktopApp } from './openUrl';

/** sessionStorage key of the window's profile (named when profiles were called notebooks). */
const WINDOW_KEY = 'notit-window-notebook';
const web = Platform.OS === 'web' && typeof window !== 'undefined';
const tauri = () => (web ? (window as any).__TAURI__ : undefined);

/** The profile named in the address this page was opened with (read before the router changes it). */
const askedFor: string | null = web ? new URLSearchParams(window.location?.search ?? '').get('profile') : null;

function session(): globalThis.Storage | null {
  try {
    return web && typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** The profiles this window would like to show, most wanted first (see chooseProfile()). */
export function wantedByWindow(): (string | null)[] {
  return [askedFor, session()?.getItem(WINDOW_KEY) ?? null];
}

export function setWindowProfile(id: string) {
  try {
    session()?.setItem(WINDOW_KEY, id);
  } catch {
    // storage blocked: the window falls back to the profile used last
  }
}

/** The desktop app can open a window per profile. */
export const canOpenWindows = isDesktopApp && !!(web && (window as any).__TAURI__?.webviewWindow?.WebviewWindow);

const currentWindow = () => tauri()?.window?.getCurrentWindow?.();
/** Desktop app: this window's label ('main' for the first one; '' elsewhere). */
export const windowLabel = (): string => (canOpenWindows ? String(currentWindow()?.label ?? '') : '');

/**
 * Desktop app: this page is the app starting – the first window, not opened for a profile and not reloaded. Then it
 * reopens the windows that were open when the app last quit.
 */
export const isAppStart = () => windowLabel() === 'main' && wantedByWindow().every((id) => !id);

let remount: ((id: string) => void) | null = null;
/** Native: how the app loads again in place (set by app/_layout.tsx). */
export function onReloadInto(fn: (id: string) => void) {
  remount = fn;
}

/** Loads the app again showing profile `id` (web and desktop: reloads the page, at `path`). */
export function reloadInto(id: string, path = '/') {
  setWindowProfile(id);
  if (web) window.location.assign(path);
  else remount?.(id);
}

/** Desktop app: the window's title is its profile's name. */
export function setWindowTitle(title: string) {
  const win = currentWindow();
  if (win?.setTitle) Promise.resolve(win.setTitle(title)).catch(() => {});
}

const labelOf = (id: string) => `profile-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

/**
 * Desktop app: shows profile `id` in its own window – brings its window to the front (the one labelled `known`, where
 * the profile was last seen open, or its own label), or opens a new one titled `name`.
 */
export async function openProfileWindow(id: string, name: string, known = ''): Promise<void> {
  const t = tauri();
  if (!t?.webviewWindow?.WebviewWindow) return;
  const label = labelOf(id);
  for (const l of known && known !== label ? [known, label] : [label]) {
    const existing = await t.window?.Window?.getByLabel?.(l);
    if (!existing) continue;
    await existing.unminimize?.().catch(() => {});
    await existing.show?.().catch(() => {});
    await existing.setFocus?.();
    return;
  }
  const mac = /Mac/.test(navigator.userAgent);
  // Like the first window (src-tauri/tauri.conf.json, tauri.macos.conf.json).
  const w = new t.webviewWindow.WebviewWindow(label, {
    url: `/?profile=${encodeURIComponent(id)}`,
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

/** Desktop app: closes this window if another one stays open; false when it is the only one (it stays). */
export async function closeThisWindow(): Promise<boolean> {
  const t = tauri();
  const me = currentWindow();
  if (!canOpenWindows || !me) return false;
  const all: { label: string }[] = (await t.window?.getAllWindows?.().catch(() => [])) ?? [];
  if (!all.some((w) => w.label !== me.label)) return false;
  await me.destroy?.();
  return true;
}

/** Calls `fn` whenever this window (or tab) comes to the front. Returns the stop function. */
export function onWindowFocus(fn: () => void): () => void {
  if (!web) return () => {};
  window.addEventListener('focus', fn);
  return () => window.removeEventListener('focus', fn);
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
