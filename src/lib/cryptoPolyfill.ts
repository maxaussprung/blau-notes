/**
 * iOS/Android: Hermes has no Web Crypto, but the sync key (src/lib/syncKey.ts, via @noble/hashes) needs
 * `crypto.getRandomValues`. expo-crypto provides it from the system's secure random source. Imported first in
 * app/_layout.tsx; browsers and the desktop app have their own (cryptoPolyfill.web.ts).
 */
import { getRandomValues } from 'expo-crypto';

const g = globalThis as { crypto?: Partial<Crypto> };
if (typeof g.crypto?.getRandomValues !== 'function') {
  g.crypto = Object.assign(g.crypto ?? {}, { getRandomValues: getRandomValues as Crypto['getRandomValues'] });
}
