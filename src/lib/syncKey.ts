/**
 * The sync key: 24 words that are all a device needs to sync – no account name, email or password.
 *
 * The words are 256 random bits in BIP39 form (English list, its own checksum in the last word): easy to write down,
 * to read out and to put in a QR code (the QR code's text is the 24 words, separated by single spaces). Each word is
 * also recognised by its first four letters.
 *
 * From the 256 bits, HKDF-SHA256 derives three independent secrets:
 *   - the auth token, sent to the sync server; the server stores only its SHA-256 (the account id),
 *   - the content key: XChaCha20-Poly1305 for notes, profile names and image files,
 *   - the image-name key: an HMAC turning an image's name into the name it has on the server.
 * The server never sees the key itself or anything decrypted. Losing the key means the synced data can't be read
 * by anyone – the notes on each device stay, of course.
 *
 * Pure JS (audited @noble / @scure libraries, MIT): the same in browsers, Tauri web views and Hermes; only random
 * numbers come from `crypto.getRandomValues`.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { entropyToMnemonic, mnemonicToEntropy } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { bytesToBase64 } from './base64';

const SYNC_KEY_WORDS = 24;

const enc = new TextEncoder();
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** A new random sync key: 24 words separated by single spaces. */
export function createSyncKey(): string {
  return entropyToMnemonic(randomBytes(32), wordlist);
}

/** The 24 words of 32 key bytes. */
export function syncKeyWords(key: Uint8Array): string {
  if (key.length !== 32) throw new Error('A sync key has 32 bytes');
  return entropyToMnemonic(key, wordlist);
}

/** Word by its first four letters (BIP39 words differ there), or whole. */
const BY_PREFIX = new Map(wordlist.map((w) => [w.slice(0, 4), w]));

/**
 * Reads a sync key as typed, pasted or scanned: any case, spaces, line breaks, commas or numbering between the words,
 * words shortened to their first four letters. Gives the key's 32 bytes and its tidy form, or a plain-language error.
 */
export function parseSyncKey(text: string): { key: Uint8Array; words: string } | { error: string } {
  const raw = text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  if (!raw.length) return { error: 'Enter your sync key (24 words).' };
  if (raw.length !== SYNC_KEY_WORDS) {
    return { error: `A sync key has 24 words – this has ${raw.length}.` };
  }
  const words: string[] = [];
  for (const w of raw) {
    const full = BY_PREFIX.get(w.slice(0, 4));
    // A 3-letter word is whole; any other must have at least its first four letters ("aban" for "abandon").
    if (!full || !full.startsWith(w) || (w.length < 4 && w !== full)) return { error: `“${w}” isn’t a word of a sync key. Check its spelling.` };
    words.push(full);
  }
  const tidy = words.join(' ');
  try {
    return { key: mnemonicToEntropy(tidy, wordlist), words: tidy };
  } catch {
    return { error: 'One of the words doesn’t fit – check the key word by word.' };
  }
}

export type SyncSecrets = {
  /** Sent to the server as `Authorization: Bearer …` (base64url, 43 characters). */
  authToken: string;
  /** SHA-256 of the auth token (hex): the account's id on the server. */
  accountId: string;
  contentKey: Uint8Array;
  imageNameKey: Uint8Array;
};

const SALT = enc.encode('notit sync key v1');
const derive = (key: Uint8Array, info: string) => hkdf(sha256, key, SALT, enc.encode(info), 32);

const base64url = (bytes: Uint8Array) => bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The secrets of a sync key (always the same for the same key). */
export function deriveSyncSecrets(key: Uint8Array): SyncSecrets {
  if (key.length !== 32) throw new Error('A sync key has 32 bytes');
  const authToken = base64url(derive(key, 'auth token'));
  return {
    authToken,
    accountId: hex(sha256(enc.encode(authToken))),
    contentKey: derive(key, 'content key'),
    imageNameKey: derive(key, 'image names'),
  };
}

/** Format of sealed bytes: version 1, then the 24-byte nonce, then ciphertext and tag. */
const VERSION = 1;
const NONCE = 24;

/**
 * Encrypts `plain` (XChaCha20-Poly1305, random nonce). `context` (e.g. "notebook <id> segment" – the protocol's name for a profile) is authenticated
 * but not stored: sealed bytes only open in the same context, so the server can't swap them between profiles or
 * kinds of data.
 */
export function seal(key: Uint8Array, plain: Uint8Array, context: string): Uint8Array {
  const nonce = randomBytes(NONCE);
  const box = xchacha20poly1305(key, nonce, enc.encode(context)).encrypt(plain);
  const out = new Uint8Array(1 + NONCE + box.length);
  out[0] = VERSION;
  out.set(nonce, 1);
  out.set(box, 1 + NONCE);
  return out;
}

/** The plain bytes, or null when they don't open: another key, another context, damaged or not sealed at all. */
export function open(key: Uint8Array, sealed: Uint8Array, context: string): Uint8Array | null {
  if (sealed.length < 1 + NONCE + 16 || sealed[0] !== VERSION) return null;
  try {
    return xchacha20poly1305(key, sealed.subarray(1, 1 + NONCE), enc.encode(context)).decrypt(sealed.subarray(1 + NONCE));
  } catch {
    return null;
  }
}

/**
 * The name an image file has on the server: an HMAC of its name in the app (`<sha256 of the bytes>.<ext>`, so of
 * its content), keyed with a secret of the sync key. The server can't tell which picture it is (a plain hash
 * could be compared with known pictures), and every device can still work it out from the notes alone.
 */
export function serverImageName(imageNameKey: Uint8Array, name: string): string {
  return hex(hmac(sha256, imageNameKey, enc.encode(`image ${name}`)));
}

/** A new random profile id (32 hex digits). */
export const newProfileId = () => hex(randomBytes(16));
