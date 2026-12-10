import { createContext, useContext } from 'react';
import { Platform, useWindowDimensions } from 'react-native';

export type ShellState = {
  isWide: boolean;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  currentSpaceId: string;
  setCurrentSpaceId: (id: string) => void;
  openFeedback: () => void;
  /** The keyboard shortcuts dialog (src/ui/ShortcutsModal.tsx). */
  openShortcuts: () => void;
};

export const ShellContext = createContext<ShellState>({
  isWide: true,
  sidebarOpen: false,
  setSidebarOpen: () => {},
  currentSpaceId: '',
  setCurrentSpaceId: () => {},
  openFeedback: () => {},
  openShortcuts: () => {},
});

export const useShell = () => useContext(ShellContext);

/**
 * Whether Keyboard shortcuts is offered (sidebar row, Settings → Help): not in the phone app, which has no keyboard
 * to speak of; yes on tablets (a hardware keyboard is common) and on the web at any width, where a narrow window
 * can't be told apart from a phone. A phone is a screen whose short side is under 600 points, so turning it doesn't
 * change the answer.
 */
export function useOffersKeyboardShortcuts(): boolean {
  const { width, height } = useWindowDimensions();
  return Platform.OS === 'web' || Math.min(width, height) >= 600;
}
