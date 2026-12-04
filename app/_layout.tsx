import { router, Slot, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Provider, useValue } from 'tinybase/ui-react';
import { addSubpage, ensureSpaceColors, isPageAlive, liveSpaceIds, repairTree, seedIfEmpty } from '@/data/model';
import { startPersistence } from '@/data/persist';
import { indexes, store } from '@/data/store';
import { LOCAL, localStore, STATUS, statusStore } from '@/data/local';
import { getSyncConfig, startSync } from '@/data/sync';
import * as backup from '@/data/backup';
import { hasNativeMenu, installCursorStyles, installDesktopFeel, onMenuAction } from '@/lib/desktop';
import { globalKeyAction } from '@/lib/globalKeys';
import { isDesktopApp } from '@/lib/openUrl';
import { isApple } from '@/lib/shortcuts';
import { installErrorBuffer } from '@/lib/appInfo';
import { checkForUpdate } from '@/lib/updater';
import { FeedbackModal } from '@/ui/FeedbackModal';
import { ShortcutsModal } from '@/ui/ShortcutsModal';
import { ShellContext } from '@/ui/shell';
import { Sidebar } from '@/ui/Sidebar';
import { UpdateBanner } from '@/ui/UpdateBanner';
import { useTheme, WIDE } from '@/ui/theme';

const { runDailyBackup } = backup;

// Development builds only: handles for manual testing from the browser console.
if (__DEV__) (globalThis as any).__notesDev = { backup, store, localStore };

installCursorStyles();
installDesktopFeel();
// Last few errors (in memory only) for "Include app info" in feedback.
installErrorBuffer();

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const t = useTheme();

  useEffect(() => {
    let persister: { destroy: () => unknown } | undefined;
    startPersistence()
      .then((p) => {
        persister = p;
        const seeded = seedIfEmpty();
        if (seeded) localStore.setValues({ ...localStore.getValues(), pristine: true, seedSpaceId: seeded });
        ensureSpaceColors();
        repairTree(); // leftovers of merges (sync, backup import) from older versions
        // First open of the day: back up (after sync had a moment to bring in other devices' changes).
        setTimeout(() => runDailyBackup().catch(() => {}), 4000);
        // The first real edit makes this device's data worth keeping.
        store.addDidFinishTransactionListener(() => {
          if (!localStore.getValue('pristine')) return;
          const [changedCells] = store.getTransactionChanges();
          if (Object.keys(changedCells).length) localStore.setValue('pristine', false);
        });
      })
      .catch((e) => {
        console.error('Failed to load notes', e);
        seedIfEmpty();
      })
      .finally(() => setReady(true));
    return () => {
      persister?.destroy();
    };
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Provider store={store} indexes={indexes} storesById={{ [LOCAL]: localStore, [STATUS]: statusStore }}>
        {ready ? (
          <>
            <SyncManager />
            <Shell />
          </>
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.bg }}>
            <ActivityIndicator color={t.muted} />
          </View>
        )}
      </Provider>
    </SafeAreaProvider>
  );
}

/** Starts/stops sync whenever the sync settings change. */
function SyncManager() {
  const server = useValue('syncServer', LOCAL);
  const user = useValue('syncUser', LOCAL);
  const key = useValue('syncKey', LOCAL);
  useEffect(() => {
    const config = getSyncConfig();
    if (!config) return;
    return startSync(config);
  }, [server, user, key]);
  return null;
}

/** The dialogs over the page (src/ui/Dialog.tsx); at most one is open. */
type Dialog = 'feedback' | 'shortcuts' | null;

function Shell() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const isWide = width >= WIDE;
  const path = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentSpaceId, setCurrentSpaceId] = useState(() => liveSpaceIds()[0] ?? '');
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
            <View style={{ width: 260, borderRightWidth: 1, borderRightColor: t.border }}>
              <Sidebar />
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
