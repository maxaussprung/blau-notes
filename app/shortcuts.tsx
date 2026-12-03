import { router } from 'expo-router';
import { useEffect } from 'react';
import { useShell } from '@/ui/shell';

/** Old links to /shortcuts: open the shortcuts dialog (src/ui/ShortcutsModal.tsx) over the home page. */
export default function ShortcutsLink() {
  const { openShortcuts } = useShell();
  useEffect(() => {
    router.replace('/');
    openShortcuts();
  }, [openShortcuts]);
  return null;
}
