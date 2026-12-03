import { Linking, Platform } from 'react-native';
import { safeHref } from './links';

/** True inside the Tauri desktop app (withGlobalTauri exposes window.__TAURI__). */
export const isDesktopApp = Platform.OS === 'web' && typeof window !== 'undefined' && !!(window as any).__TAURI__;

/**
 * Opens a link in the system browser – also from the desktop app's webview. Only http(s), mailto
 * and tel are opened; anything else (javascript:, data:, vbscript:, file:…) is ignored.
 *
 * Desktop: the opener plugin only opens what its scope allows – `opener:allow-default-urls` in
 * src-tauri/capabilities/default.json (the same four schemes); `allow-open-url` alone allows nothing.
 */
export function openUrl(url: string): Promise<void> {
  const safe = safeHref(url);
  if (!safe) return Promise.resolve();
  // A failed open is reported – console.error also lands in the feedback form's "recent errors" –
  // without the address, which may be private.
  const failed = (err: unknown) =>
    console.error(`Could not open link: ${String((err as any)?.message ?? err).split(safe).join('<url>')}`);
  const tauri = isDesktopApp ? (window as any).__TAURI__ : undefined;
  try {
    return Promise.resolve(tauri?.opener?.openUrl ? tauri.opener.openUrl(safe) : Linking.openURL(safe)).catch(failed);
  } catch (err) {
    failed(err);
    return Promise.resolve();
  }
}
