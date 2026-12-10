// Types for nodeHelpers.mjs (the e2e specs are typechecked without Node's types).
export function syncServerInstalled(): boolean;
export function startSyncServer(user: string): Promise<{
  url: string;
  key: string;
  storedSha(name: string): string | null;
  stop(): void;
}>;
export function sha256OfBase64(b64: string): string;
export function sizeOfBase64(b64: string): number;
export function tempFile(name: string, b64: string): string;
export function releasedBackups(): { tag: string; path: string }[];
