// First: the sync key needs crypto.getRandomValues, which Hermes lacks (src/lib/cryptoPolyfill.ts).
import '@/lib/cryptoPolyfill';
import Constants from 'expo-constants';
import { router, Slot, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Provider } from 'tinybase/ui-react';
import { seedFirstRun, watchFirstEdit } from '@/data/firstRun';
import { addSubpage, ensureSpaceColors, isPageAlive, primarySpaceId, repairTree } from '@/data/model';
import {
  readProfileTables, removeProfileStorage, saveNow, setBeforeWindowClose, startDevicePersistence, startPersistence, writeProfileContent,
} from '@/data/persist';
import { indexes, store } from '@/data/store';
import { DEVICE, deviceStore, LOCAL, localStore, STATUS, statusStore } from '@/data/local';
import { setProfileApp } from '@/data/profileActions';
import {
  adoptDeviceValues, chooseProfile, clearProfileWindow, currentProfileId, currentProfileName, FIRST_PROFILE_ID, lastUsedProfile,
  PROFILES, profileName, profileWindow, rememberUsed, setCurrentProfile, setProfileStorage, setProfileWindow, takeOpenAtQuit,
} from '@/data/profiles';
import * as sync from '@/data/sync';
import * as backup from '@/data/backup';
import { hasNativeMenu, installCursorStyles, installDesktopFeel, onMenuAction } from '@/lib/desktop';
import { globalKeyAction } from '@/lib/globalKeys';
import { isDesktopApp } from '@/lib/openUrl';
import {
  closeThisWindow, isAppStart, onReloadInto, onWindowFocus, openProfileWindow, reloadInto, setWindowProfile, setWindowTitle,
  wantedByWindow, windowLabel,
} from '@/lib/profileWindows';
import { askPersistentStorage } from '@/lib/persistentStorage';
import { isApple } from '@/lib/shortcuts';
import { installErrorBuffer } from '@/lib/appInfo';
import { checkForUpdate } from '@/lib/updater';
import { FeedbackModal } from '@/ui/FeedbackModal';
import { ShortcutsModal } from '@/ui/ShortcutsModal';
import { Button } from '@/ui/primitives';
import { ShellContext } from '@/ui/shell';
import { Sidebar } from '@/ui/Sidebar';
import { SidebarResizer, useSidebarWidth } from '@/ui/SidebarResizer';
import { UpdateBanner } from '@/ui/UpdateBanner';
import { useTheme, WIDE } from '@/ui/theme';

const { runDailyBackup, startPreUpdateBackup } = backup;

// Development builds only: handles for manual testing from the browser console.
if (__DEV__) (globalThis as any).__notesDev = { backup, store, localStore, deviceStore, sync };

installCursorStyles();
installDesktopFeel();
// Last few errors (in memory only) for "Include app info" in feedback.
installErrorBuffer();

type Load = 'loading' | 'ready' | 'failed';

/** The device store (list of profiles, device settings) is loaded once per page and kept saved. */
let device: Promise<{ flush: () => Promise<void>; destroy: () => void }> | null = null;
function startDevice() {
  device ??= startDevicePersistence().catch((e) => {
    device = null; // "Try again" loads it again
    throw e;
  });
  return device;
}

/** Desktop app: the other profiles that were open in a window when the app last quit (reopened once this one shows). */
let reopenAtStart: string[] = [];

/**
 * Opens this window's profile (src/data/profiles.ts): the one asked for in the address or shown before a reload,
 * else – the desktop app starting – the ones that were open when it last quit (this window takes the one used last,
 * the others get their windows back), else the one used last on this device, else the first. Then loads and keeps
 * saving its notes.
 */
async function openProfile() {
  const d = await startDevice();
  const openAtQuit = isAppStart() ? takeOpenAtQuit() : [];
  const id = chooseProfile([...wantedByWindow(), ...openAtQuit, lastUsedProfile()]);
  reopenAtStart = openAtQuit.filter((other) => other !== id);
  setCurrentProfile(id);
  setWindowProfile(id);
  rememberUsed(id);
  // Desktop app: the profile is open in this window now (Open finds it; the next start reopens it).
  if (windowLabel()) setProfileWindow(id, windowLabel());
  setProfileStorage({ read: readProfileTables, remove: removeProfileStorage, write: writeProfileContent });
  setProfileApp({
    saveDevice: d.flush,
    openWindow: (other) => openProfileWindow(other, profileName(other), profileWindow(other)),
    closeWindow: closeThisWindow,
  });
  // Closing the window: its profile isn't open any more (saved with the last save before it closes).
  setBeforeWindowClose(() => windowLabel() && clearProfileWindow(id, windowLabel()));
  const p = await startPersistence(id);
  // The first start with profiles: the device settings kept with "My notes" until now become the device's.
  if (id === FIRST_PROFILE_ID) adoptDeviceValues(localStore);
  return p;
}

/**
 * The window's title (desktop) follows the open profile's name; coming to the front makes it the profile used last
 * (the next start opens it). At the app's start, the other windows open last time open again.
 */
function useProfileWindow(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    setWindowTitle(currentProfileName());
    const id = deviceStore.addRowListener(PROFILES, currentProfileId(), () => setWindowTitle(currentProfileName()));
    const stopFocus = onWindowFocus(() => rememberUsed(currentProfileId()));
    const others = reopenAtStart;
    reopenAtStart = [];
    void (async () => {
      for (const other of others) await openProfileWindow(other, profileName(other)).catch(() => {});
    })();
    return () => {
      deviceStore.delListener(id);
      stopFocus();
    };
  }, [ready]);
}

export default function RootLayout() {
  const [load, setLoad] = useState<Load>('loading');
  // Bumped by "Try again" on the error screen: loads again.
  const [attempt, setAttempt] = useState(0);
  const t = useTheme();

  useEffect(() => {
    let cancelled = false;
    let persister: { destroy: () => unknown } | undefined;
    let stopWatching: (() => void) | undefined;
    openProfile()
      .then((p) => {
        if (cancelled) return void p.destroy();
        persister = p;
        // Loading a profile into this window (after deleting the open one, or with the synced profile in place of
        // its pages) loads the app again (src/lib/profileWindows.ts); leaving stops saving first, so nothing is
        // written after its data is gone or replaced.
        setProfileApp({
          open: async (id, path) => {
            await saveNow().catch(() => {});
            persister?.destroy();
            persister = undefined;
            reloadInto(id, path);
          },
          leave: () => {
            persister?.destroy();
            persister = undefined;
          },
        });
        // Web: ask the browser not to clear the notes when the disk runs low.
        void askPersistentStorage();
        // First start of a new version: copy the notes before anything below or sync can change them (written a
        // moment later, in the background; if it fails, the next start tries again).
        startPreUpdateBackup(Constants.expoConfig?.version ?? '').catch((e) => console.warn('Backup before the update failed', e));
        seedFirstRun();
        ensureSpaceColors();
        repairTree(); // leftovers of merges (sync, backup import) from older versions
        // The first edit made on this device makes its data worth keeping (src/data/firstRun.ts).
        stopWatching = watchFirstEdit();
        setLoad('ready');
      })
      .catch((e) => {
        if (cancelled) return;
        // Nothing would be saved: don't seed, sync or show the editor – say so and offer to try again.
        console.error('Failed to load notes', e);
        setLoad('failed');
      });
    return () => {
      cancelled = true;
      stopWatching?.();
      persister?.destroy();
    };
  }, [attempt]);

  // Native: loading the profile again happens in place (web and desktop reload the page instead).
  useEffect(() => {
    onReloadInto(() => {
      store.setMergeableContent([[{}, '', 0] as any, [{}, '', 0] as any]);
      localStore.delValues();
      setLoad('loading');
      setAttempt((n) => n + 1);
    });
  }, []);

  useDailyBackups(load === 'ready');
  useProfileWindow(load === 'ready');

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Provider store={store} indexes={indexes} storesById={{ [LOCAL]: localStore, [DEVICE]: deviceStore, [STATUS]: statusStore }}>
        {load === 'ready' ? (
          <>
            <SyncManager />
            <Shell />
          </>
        ) : load === 'failed' ? (
          <LoadFailed
            onRetry={() => {
              setLoad('loading');
              setAttempt((n) => n + 1);
            }}
          />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.bg }}>
            <ActivityIndicator color={t.muted} />
          </View>
        )}
      </Provider>
    </SafeAreaProvider>
  );
}

/** Shown instead of the app when the saved notes couldn't be opened; nothing was changed or saved. */
function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const t = useTheme();
  return (
    <View role="alert" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: t.bg }}>
      <View style={{ maxWidth: 420, width: '100%', gap: 12 }}>
        <Text role="heading" aria-level={1} style={{ color: t.text, fontSize: 22, fontWeight: '700' }}>
          Your notes couldn’t be opened
        </Text>
        <Text style={{ color: t.muted, fontSize: 15, lineHeight: 22 }}>
          Notit couldn’t read the notes stored on this device, so it hasn’t opened them and nothing was changed.
          Close other Notit windows or tabs, then try again.
        </Text>
        <View style={{ flexDirection: 'row', marginTop: 8 }}>
          <Button label="Try again" kind="primary" onPress={onRetry} />
        </View>
      </View>
    </View>
  );
}

/** How often an open app checks whether today's backup is still due. */
const BACKUP_CHECK_MS = 60 * 60 * 1000;

/**
 * Daily backup: a few seconds after start (sync gets a moment to bring in other devices' changes), then whenever
 * the window or tab is shown again and once an hour – an app left open for days still backs up every day.
 * runDailyBackup() does nothing once today's backup exists.
 */
function useDailyBackups(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const run = () => void runDailyBackup().catch(() => {});
    const first = setTimeout(run, 4000);
    const hourly = setInterval(run, BACKUP_CHECK_MS);
    let stopVisible = () => {};
    if (Platform.OS === 'web') {
      if (typeof document !== 'undefined') {
        const onVisible = () => document.visibilityState === 'visible' && run();
        document.addEventListener('visibilitychange', onVisible);
        stopVisible = () => document.removeEventListener('visibilitychange', onVisible);
      }
    } else {
      const sub = AppState.addEventListener('change', (state) => state === 'active' && run());
      stopVisible = () => sub.remove();
    }
    return () => {
      clearTimeout(first);
      clearInterval(hourly);
      stopVisible();
    };
  }, [ready]);
}

/** Syncs the open profile while it has a sync key (src/data/sync.ts follows its settings). */
function SyncManager() {
  useEffect(() => sync.startSync(), []);
  return null;
}

/** The dialogs over the page (src/ui/Dialog.tsx); at most one is open. */
type Dialog = 'feedback' | 'shortcuts' | null;

function Shell() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const isWide = width >= WIDE;
  const sidebar = useSidebarWidth(width);
  const path = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentSpaceId, setCurrentSpaceId] = useState(() => primarySpaceId() ?? '');
  // One dialog at a time: opening Feedback closes Keyboard shortcuts and the other way round.
  const [dialog, setDialog] = useState<Dialog>(null);
  const insets = useSafeAreaInsets();
  const drawerRef = useRef<any>(null);
  const drawerOpen = !isWide && sidebarOpen;
  useDrawerFocus(drawerOpen, drawerRef, () => setSidebarOpen(false));
  const menuTarget = useRef({ path, currentSpaceId });
  useEffect(() => {
    menuTarget.current = { path, currentSpaceId };
  });

  // Global keys (src/lib/globalKeys.ts: which key does what, browser vs. desktop app with or without its menu).
  // Capture phase: RN Web's TextInput stops key events from bubbling, so this also works while typing in a
  // block or field. Never while an IME is composing (the keys belong to the composition then).
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const env = { apple: isApple, desktop: isDesktopApp, nativeMenu: hasNativeMenu };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const action = globalKeyAction(e, env);
      if (!action) return;
      e.preventDefault();
      if (action === 'feedback' || action === 'shortcuts') setDialog((open) => (open === action ? null : action));
      else if (action === 'settings') router.push('/settings' as any);
      else newPage(menuTarget.current);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Desktop app menu: New page, Send Feedback… (toggles, like Keyboard Shortcuts), Settings, Keyboard Shortcuts, Check for Updates.
  useEffect(
    () =>
      onMenuAction((action) => {
        if (action === 'feedback' || action === 'shortcuts') setDialog((open) => (open === action ? null : action));
        else if (action === 'settings') router.push('/settings' as any);
        else if (action === 'new-page') newPage(menuTarget.current);
        else if (action === 'check-updates') void checkForUpdate(true);
      }),
    [],
  );

  const ctx = useMemo(
    () => ({
      isWide,
      sidebarOpen,
      setSidebarOpen,
      currentSpaceId,
      setCurrentSpaceId,
      openFeedback: () => setDialog('feedback'),
      openShortcuts: () => setDialog('shortcuts'),
    }),
    [isWide, sidebarOpen, currentSpaceId],
  );

  return (
    <ShellContext.Provider value={ctx}>
      <SafeAreaView style={{ flex: 1, backgroundColor: isWide ? t.sidebar : t.bg }} edges={['top', 'left', 'right']}>
        <View style={{ flex: 1, flexDirection: 'row' }}>
          {isWide && (
            <View style={{ width: sidebar.width, borderRightWidth: 1, borderRightColor: t.border, zIndex: 1 }}>
              <Sidebar />
              <SidebarResizer width={sidebar.width} windowWidth={width} setDragging={sidebar.setDragging} />
            </View>
          )}
          <View style={{ flex: 1, backgroundColor: t.bg }}>
            <Slot />
          </View>
        </View>
        {!isWide && sidebarOpen && (
          <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, flexDirection: 'row' }}>
            <View
              ref={drawerRef}
              role="dialog"
              aria-modal
              aria-label="Sidebar"
              style={{
                width: Math.min(300, width * 0.82) + insets.left,
                paddingTop: insets.top,
                paddingBottom: insets.bottom,
                paddingLeft: insets.left,
                backgroundColor: t.sidebar,
                shadowColor: '#000',
                shadowOpacity: 0.2,
                shadowRadius: 12,
              }}
            >
              <Sidebar />
            </View>
            {/* Tap to close; no tab stop (Esc closes from the keyboard). */}
            <Pressable
              style={{ flex: 1, backgroundColor: t.overlay }}
              tabIndex={-1}
              aria-label="Close sidebar"
              onPress={() => setSidebarOpen(false)}
            />
          </View>
        )}
        {isDesktopApp && <UpdateBanner />}
        <FeedbackModal visible={dialog === 'feedback'} onClose={() => setDialog(null)} fallbackFocus={menuButton} />
        <ShortcutsModal visible={dialog === 'shortcuts'} onClose={() => setDialog(null)} fallbackFocus={menuButton} />
      </SafeAreaView>
    </ShellContext.Provider>
  );
}

/**
 * New page (desktop menu / ⌘N, browser ⌘⌥N / Alt+N): a sub-page at the end of the open page, else of the
 * current space's root page; opens it with the title focused.
 */
function newPage({ path, currentSpaceId }: { path: string; currentSpaceId: string }) {
  const open = path.startsWith('/page/') ? path.slice('/page/'.length) : '';
  const parent = open && isPageAlive(open) ? open : String(store.getCell('spaces', currentSpaceId, 'rootPageId') ?? '');
  if (!parent) return;
  const { childPageId } = addSubpage(parent, undefined);
  router.push(`/page/${childPageId}?focusTitle=1` as any);
}

/** The phone header's ☰ button (web), where focus goes back when the drawer closes. */
function menuButton(): any {
  return typeof document === 'undefined' ? null : document.querySelector('[aria-label="Open sidebar"]');
}

const FOCUSABLE = 'a[href], button, input, textarea, select, [tabindex]';

/**
 * Web, phone drawer: focus moves into the drawer on open (the current page's row, else the first
 * control), Tab / Shift+Tab stay inside, Esc closes; on close focus returns to the opener (☰).
 */
function useDrawerFocus(open: boolean, ref: React.RefObject<any>, close: () => void) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (Platform.OS !== 'web' || !open) return;
    const opener = document.activeElement as HTMLElement | null;
    const drawer = ref.current as HTMLElement | null;
    const tabbables = () =>
      drawer
        ? ([...drawer.querySelectorAll(FOCUSABLE)] as HTMLElement[]).filter(
            (el) => el.tabIndex >= 0 && !(el as any).disabled && el.getClientRects().length > 0,
          )
        : [];
    const initial = (drawer?.querySelector('[role="treeitem"][aria-selected="true"]') as HTMLElement | null) ?? tabbables()[0];
    initial?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Leave Esc to a dialog on top (e.g. Send feedback) and to menus inside the drawer.
        if (e.defaultPrevented || !drawer?.contains(document.activeElement)) return;
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = tabbables();
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (i === -1 || (e.shiftKey && i === 0) || (!e.shiftKey && i === list.length - 1)) {
        e.preventDefault();
        list[e.shiftKey ? list.length - 1 : 0].focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      // Back to ☰ – unless focus already went somewhere useful (a dialog, the page that opened).
      setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body && active.isConnected) return;
        (opener?.isConnected ? opener : menuButton())?.focus();
      }, 0);
    };
  }, [open, ref]);
}
