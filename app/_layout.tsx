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
import { installDesktopFeel, onMenuAction } from '@/lib/desktop';
import { isDesktopApp } from '@/lib/openUrl';
import { toggleShortcuts } from '@/lib/shortcuts';
import { installErrorBuffer } from '@/lib/appInfo';
const { runDailyBackup } = backup;

// Development builds only: handles for manual testing from the browser console.
if (__DEV__) (globalThis as any).__notesDev = { backup, store, localStore };
import { FeedbackModal } from '@/ui/FeedbackModal';
import { ShellContext } from '@/ui/shell';
import { Sidebar } from '@/ui/Sidebar';
import { useTheme, WIDE } from '@/ui/theme';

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

function Shell() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const isWide = width >= WIDE;
  const path = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentSpaceId, setCurrentSpaceId] = useState(() => liveSpaceIds()[0] ?? '');
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const menuTarget = useRef({ path, currentSpaceId });
  useEffect(() => {
    menuTarget.current = { path, currentSpaceId };
  });

  // Global keys (listed in src/lib/shortcuts.ts – keep that list current):
  // Cmd/Ctrl+Shift+I opens Send feedback, Cmd/Ctrl+/ toggles the shortcuts list (in the desktop app the
  // Help menu's accelerator does that, so it isn't handled twice). Capture phase: RN Web's TextInput stops
  // key events from bubbling, so this also works while typing in a block or field.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setFeedbackOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === '/' && !isDesktopApp) {
        e.preventDefault();
        toggleShortcuts(menuTarget.current.path);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Desktop app menu: New page, Send feedback, Settings, Keyboard Shortcuts.
  useEffect(
    () =>
      onMenuAction((action) => {
        if (action === 'feedback') setFeedbackOpen(true);
        else if (action === 'settings') router.push('/settings' as any);
        else if (action === 'shortcuts') toggleShortcuts(menuTarget.current.path);
        else if (action === 'new-page') {
          // A sub-page at the end of the open page, else of the current space's root page.
          const { path, currentSpaceId } = menuTarget.current;
          const open = path.startsWith('/page/') ? path.slice('/page/'.length) : '';
          const parent = open && isPageAlive(open) ? open : String(store.getCell('spaces', currentSpaceId, 'rootPageId') ?? '');
          if (!parent) return;
          const { childPageId } = addSubpage(parent, undefined);
          router.push(`/page/${childPageId}?focusTitle=1` as any);
        }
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
      openFeedback: () => setFeedbackOpen(true),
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
            <Pressable style={{ flex: 1, backgroundColor: t.overlay }} onPress={() => setSidebarOpen(false)} />
          </View>
        )}
        <FeedbackModal visible={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      </SafeAreaView>
    </ShellContext.Provider>
  );
}
