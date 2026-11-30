import { Linking, Platform } from 'react-native';

/** True inside the Tauri desktop app (withGlobalTauri exposes window.__TAURI__). */
export const isDesktopApp = Platform.OS === 'web' && typeof window !== 'undefined' && !!(window as any).__TAURI__;

/** Opens a link in the system browser – also from the desktop app's webview. */
export function openUrl(url: string) {
  const tauri = isDesktopApp ? (window as any).__TAURI__ : undefined;
  if (tauri?.opener?.openUrl) return tauri.opener.openUrl(url).catch(() => {});
  return Linking.openURL(url).catch(() => {});
}
