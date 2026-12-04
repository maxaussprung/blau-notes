/**
 * Desktop app updates (Tauri updater, src-tauri/src/lib.rs): the app asks GitHub Releases for a newer
 * signed version at startup, every few hours, from the menu (Check for Updates…) and from Settings → About
 * (Windows has no menu). Installing saves
 * the notes first, then downloads, verifies, installs and restarts. Browser and phones never run this.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { saveNow } from '@/data/persist';
import { isDesktopApp } from './openUrl';

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available'; version: string; notes?: string }
  | { kind: 'latest'; version: string }
  | { kind: 'installing'; version: string; progress: number | null }
  | { kind: 'error'; message: string };

const FIRST_CHECK_MS = 5_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

let state: UpdateState = { kind: 'idle' };
/** "Later" hides a version until the next manual check or restart. */
let dismissed: string | null = null;
const listeners = new Set<() => void>();

function set(next: UpdateState) {
  state = next;
  listeners.forEach((l) => l());
}

const tauri = () => (window as any).__TAURI__;
const invoke = <T,>(cmd: string): Promise<T> => tauri().core.invoke(cmd);
function message(e: unknown): string {
  const raw = typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);
  // reqwest's "error sending request for url (…)" and friends: offline, DNS, server down.
  if (/sending request|connect|dns|timed? ?out|network/i.test(raw)) return 'Couldn’t reach the update server. Check your internet connection and try again.';
  if (/signature/i.test(raw)) return 'The download couldn’t be verified, so it wasn’t installed.';
  return raw;
}

/** Manual checks report "up to date" and errors; automatic ones stay quiet unless there's an update. */
export async function checkForUpdate(manual: boolean) {
  if (!isDesktopApp || state.kind === 'installing' || state.kind === 'checking') return;
  if (manual) {
    dismissed = null;
    set({ kind: 'checking' });
  }
  try {
    const found = await invoke<{ version: string; notes?: string | null } | null>('check_update');
    if (found && found.version !== dismissed) set({ kind: 'available', version: found.version, notes: found.notes ?? undefined });
    else if (manual) set({ kind: 'latest', version: String(await tauri().app.getVersion()) });
  } catch (e) {
    if (manual) set({ kind: 'error', message: message(e) });
  }
}

export async function installUpdate() {
  if (state.kind !== 'available') return;
  const { version } = state;
  set({ kind: 'installing', version, progress: null });
  let unlisten: (() => void) | undefined;
  try {
    unlisten = await tauri().event.listen('update-progress', (e: { payload: number }) =>
      set({ kind: 'installing', version, progress: e.payload }),
    );
    // Windows closes the app to run the installer: everything must be on disk before that.
    await saveNow();
    await invoke('install_update'); // restarts the app when done
  } catch (e) {
    set({ kind: 'error', message: message(e) });
  } finally {
    unlisten?.();
  }
}

export function dismissUpdate() {
  if (state.kind === 'available') dismissed = state.version;
  if (state.kind !== 'installing') set({ kind: 'idle' });
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

/** Mount once (app shell): checks shortly after startup and then every few hours. */
export function useUpdateChecks() {
  useEffect(() => {
    if (!isDesktopApp) return;
    const first = setTimeout(() => void checkForUpdate(false), FIRST_CHECK_MS);
    const every = setInterval(() => void checkForUpdate(false), CHECK_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);
}
