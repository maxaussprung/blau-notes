/**
 * App-wide keys (handled in app/_layout.tsx, listed in src/lib/shortcuts.ts – keep that list current). Pure, so
 * `npm run test:keys` can check it.
 *
 * - ⌘/Ctrl+Shift+I (feedback dialog), ⌘/Ctrl+/ (shortcuts dialog), ⌘/Ctrl+, (Settings), New page: in the
 *   browser, and in the desktop app where it
 *   has no native menu (Windows). Where it has one (macOS, Linux) the menu's accelerators do these, so they
 *   aren't handled twice.
 * - New page is ⌘N / Ctrl+N in the desktop app; browsers keep those for a new window, so there it is ⌘⌥N (Apple)
 *   / Alt+N (others) – NEW_PAGE_KEYS.
 */
export type GlobalKeyAction = 'feedback' | 'shortcuts' | 'settings' | 'new-page';

export type KeyPress = { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };

export type KeyEnv = {
  /** ⌘ platform (macOS, iOS). */
  apple: boolean;
  /** Running in the desktop app (Tauri). */
  desktop: boolean;
  /** The desktop app has its native menu (src/lib/desktop.ts hasNativeMenu). */
  nativeMenu: boolean;
};

export function globalKeyAction(e: KeyPress, env: KeyEnv): GlobalKeyAction | null {
  const mod = e.metaKey || e.ctrlKey;
  // Letter by its meaning (Dvorak, AZERTY), else by position: with ⌥ a Mac reports "˜" or "Dead" for N.
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : '';
  if (env.desktop && env.nativeMenu) return null;
  // Both dialogs toggle, so the menu's accelerator and the page must never both act.
  if (mod && !e.altKey && e.shiftKey && letter === 'i') return 'feedback';
  if (e.shiftKey) return null;
  if (mod && !e.altKey && e.key === '/') return 'shortcuts';
  if (mod && !e.altKey && e.key === ',') return 'settings';
  if (letter !== 'n') return null;
  if (env.desktop) return mod && !e.altKey ? 'new-page' : null;
  // ⌘⌥N on Apple; Alt+N elsewhere (Ctrl+Alt is AltGr there, which types letters like ń).
  return e.altKey && !e.ctrlKey && (env.apple ? e.metaKey : !e.metaKey) ? 'new-page' : null;
}
