// Types for nodeHelpers.mjs (the e2e specs are typechecked without Node's types).
export function startSyncServer(options?: { quotaMb?: number }): Promise<{
  url: string;
  key: string;
  imageCount(): number;
  storesPlain(sha: string): boolean;
  stop(): void;
}>;
export function shotsDir(): string;
export function sha256OfBase64(b64: string): string;
export function sizeOfBase64(b64: string): number;
export function tempFile(name: string, b64: string): string;
export function releasedBackups(): { tag: string; path: string }[];
