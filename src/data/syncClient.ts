/**
 * Client of the end-to-end encrypted sync server (server/app.mjs): a sync key's account and its profiles.
 *
 *   const key = createSyncKey();                                  // src/lib/syncKey.ts – 24 words, shown to the user
 *   const account = await connect('https://notes.example.com', key, { create: true });
 *   const nb = await account.createRemoteProfile('Work');        // or (await account.listProfiles())[0]
 *   const sync = account.syncProfile(nb.id, store, { onStatus });  // live until sync.stop()
 *   await account.usage();                                        // { used, quota, profiles }
 *   account.close();
 *
 * Everything that leaves the device is encrypted with a key derived from the sync key; the server sees an account
 * id, profile ids, sizes and times. Failures are thrown as SyncError with a message the app can show as it is.
 */
import type { MergeableStore } from 'tinybase';
import { base64ToBytes } from '@/lib/base64';
import { deriveSyncSecrets, newProfileId, open, parseSyncKey, seal, serverImageName, type SyncSecrets } from '@/lib/syncKey';
import { type ProfileApi, type ProfileSync, type ProfileSyncOptions, type PullResult, startProfileSync } from './profileSync';

export type SyncErrorKind =
  | 'invalid-key'
  | 'invalid-address'
  | 'offline'
  | 'not-a-server'
  | 'unknown-key'
  | 'rate-limited'
  | 'closed'
  | 'full'
  | 'too-big'
  | 'gone'
  | 'conflict'
  | 'server';

/** A failure with a message in plain language, ready to show. */
export class SyncError extends Error {
  constructor(
    public kind: SyncErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'SyncError';
  }
}

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOST = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`, 'i');
const IPV6 = /^\[[0-9a-f:.]+\]$/i;

/**
 * Checks and normalises what was typed as the server address.
 * "notes.example.com" / "https://notes.example.com/" / "wss://…" → "https://notes.example.com".
 * Only http, https, ws and wss; a host is required; no spaces, query or fragment.
 */
export function normalizeServer(input: string): { url: string } | { error: string } {
  const s = input.trim();
  if (!s) return { error: 'Enter the address of your notes server.' };
  if (/\s/.test(s)) return { error: 'The server address can’t contain spaces.' };
  const m = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(s);
  if (!m && s.includes('://')) return { error: 'That doesn’t look like a server address.' };
  const scheme = (m?.[1] ?? 'https').toLowerCase();
  if (!['http', 'https', 'ws', 'wss'].includes(scheme)) {
    return { error: 'Use an http(s):// or ws(s):// address, or just the host name.' };
  }
  const rest = m ? m[2] : s;
  if (/[?#]/.test(rest)) return { error: 'The server address can’t contain “?” or “#”.' };
  const slash = rest.indexOf('/');
  const authority = slash < 0 ? rest : rest.slice(0, slash);
  const path = (slash < 0 ? '' : rest.slice(slash)).replace(/\/+$/, '');
  if (authority.includes('@')) return { error: 'Leave the user name out of the address.' };
  const hp = /^(\[[^\]]*\]|[^:]*)(?::(\d{1,5}))?$/.exec(authority);
  const host = hp?.[1] ?? '';
  if (!hp || !host || !(HOST.test(host) || IPV6.test(host))) {
    return { error: 'Enter a valid host name, e.g. notes.example.com.' };
  }
  const port = hp[2];
  if (port && (Number(port) < 1 || Number(port) > 65535)) return { error: 'The port must be between 1 and 65535.' };
  if (path && !/^(\/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)+$/.test(path)) return { error: 'The path in the address isn’t valid.' };
  const httpScheme = scheme === 'ws' ? 'http' : scheme === 'wss' ? 'https' : scheme;
  return { url: `${httpScheme}://${host.toLowerCase()}${port ? `:${port}` : ''}${path}` };
}

type RemoteProfile = {
  id: string;
  /** Decrypted; null when it can't be read with this key. */
  name: string | null;
  /** The last segment number (grows with every upload). */
  head: number;
};

type Usage = { used: number; quota: number; notebooks: number };

export type SyncAccount = {
  /** The server's address as normalizeServer() gives it. */
  server: string;
  /** The account's id on the server (SHA-256 of the auth token): the same on every device with this key. */
  accountId: string;
  listProfiles(): Promise<RemoteProfile[]>;
  /** Creates a profile on the server (its name encrypted). With `id`: the id of a local profile to sync there. */
  createRemoteProfile(name: string, id?: string): Promise<RemoteProfile>;
  renameRemoteProfile(id: string, name: string): Promise<void>;
  /** Deletes the profile from the server with its history and images (each device keeps its own copy). */
  deleteRemoteProfile(id: string): Promise<void>;
  usage(): Promise<Usage>;
  /** Deletes the account and everything stored for it; the key no longer works on this server. */
  deleteAccount(): Promise<void>;
  /** Syncs `store` with the profile, live, until stop(). See src/data/profileSync.ts. */
  syncProfile(id: string, store: MergeableStore, options?: ProfileSyncOptions): ProfileSync;
  /** Calls `listener` when profiles were added, renamed or deleted (on any device). Returns the unsubscribe. */
  onProfilesChanged(listener: () => void): () => void;
  /** Stops every profile sync and the live connection. */
  close(): void;
};

export type ConnectOptions = {
  /** Make the account if the server doesn't know the key yet (a new sync key). */
  create?: boolean;
  fetch?: typeof fetch;
  /** How long a request may take (ms) before it counts as failed. */
  timeoutMs?: number;
  /** Waits of the live connection after a failure (doubling). */
  liveRetryMs?: [min: number, max: number];
};

const SYNC_HEADER = 'X-Notit-Sync';
/** The server answers a long-poll after ~25 s; give up a bit later. */
const LIVE_TIMEOUT_MS = 40_000;

const STATUS_KIND: Record<number, SyncErrorKind> = {
  401: 'unknown-key',
  403: 'closed',
  404: 'gone',
  409: 'conflict',
  413: 'too-big',
  429: 'rate-limited',
  507: 'full',
};

const enc = new TextEncoder();
const dec = new TextDecoder();

/** The server's HTTP API with one account's token, and encryption around what goes in and out. */
function httpApi(server: string, secrets: SyncSecrets, o: ConnectOptions) {
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const host = server.replace(/^https?:\/\//, '').split('/')[0];
  const timeout = o.timeoutMs ?? 120_000;

  async function call(
    method: string,
    path: string,
    init: { body?: Uint8Array; timeoutMs?: number; ok404?: boolean; signal?: AbortSignal } = {},
  ) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => ctrl?.abort(), init.timeoutMs ?? timeout);
    init.signal?.addEventListener('abort', () => ctrl?.abort());
    let res: Response;
    try {
      res = await doFetch(`${server}/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${secrets.authToken}`,
          ...(init.body ? { 'Content-Type': 'application/octet-stream' } : {}),
        },
        body: init.body as BodyInit | undefined,
        signal: ctrl?.signal,
      });
    } catch {
      throw new SyncError('offline', `Can’t reach ${host} – retrying in the background.`);
    } finally {
      clearTimeout(timer);
    }
    if (!res.headers.get(SYNC_HEADER)) {
      throw new SyncError('not-a-server', `${host} doesn’t answer like a Notit sync server. Check the address.`);
    }
    if (res.ok || (init.ok404 && res.status === 404)) return res;
    let message = '';
    let code: string | undefined;
    try {
      const body = (await res.json()) as { error?: string; code?: string };
      message = typeof body.error === 'string' ? body.error : '';
      code = body.code;
    } catch {}
    const kind = (code as SyncErrorKind | undefined) ?? STATUS_KIND[res.status] ?? 'server';
    throw new SyncError(kind, message || 'The sync server couldn’t do that right now. It is tried again later.');
  }

  const json = async <T>(res: Response) => (await res.json()) as T;
  // The protocol (server/app.mjs) calls a profile a "notebook": its paths (/notebooks/<id>), its JSON fields and these
  // encryption contexts keep that name – changing them would break every synced profile.
  const nameContext = (id: string) => `notebook ${id} name`;
  const sealName = (id: string, name: string) => seal(secrets.contentKey, enc.encode(JSON.stringify({ name })), nameContext(id));
  const openName = (id: string, b64: string): string | null => {
    try {
      const plain = open(secrets.contentKey, base64ToBytes(b64), nameContext(id));
      const v = plain && (JSON.parse(dec.decode(plain)) as { name?: unknown });
      return v && typeof v.name === 'string' ? v.name : null;
    } catch {
      return null;
    }
  };

  return {
    host,
    call,
    json,
    sealName,
    openName,
    profile(id: string): Omit<ProfileApi, 'onHead'> {
      const segContext = `notebook ${id} segment`;
      const imgContext = (name: string) => `notebook ${id} image ${name}`;
      const imgPath = (name: string) => `/notebooks/${id}/images/${serverImageName(secrets.imageNameKey, name)}`;
      return {
        async pull(after) {
          const r = await json<Omit<PullResult, 'segments'> & { segments: { seq: number; kind: 'changes' | 'snapshot'; data: string }[] }>(
            await call('GET', `/notebooks/${id}/segments?after=${after}`),
          );
          return {
            ...r,
            segments: r.segments.map((s) => {
              let plain: Uint8Array | null = null;
              try {
                plain = open(secrets.contentKey, base64ToBytes(s.data), segContext);
              } catch {}
              return { seq: s.seq, kind: s.kind, plain };
            }),
          };
        },
        async pushChanges(plain) {
          const r = await json<{ seq: number }>(await call('POST', `/notebooks/${id}/segments`, { body: seal(secrets.contentKey, plain, segContext) }));
          return r.seq;
        },
        async pushSnapshot(plain, covers) {
          const body = seal(secrets.contentKey, plain, segContext);
          const r = await json<{ seq: number }>(await call('POST', `/notebooks/${id}/snapshots?covers=${covers}`, { body }));
          return r.seq;
        },
        images: {
          async has(name) {
            return (await call('HEAD', imgPath(name), { ok404: true })).status === 200;
          },
          async download(name) {
            const res = await call('GET', imgPath(name), { ok404: true });
            if (res.status === 404) return null;
            const plain = open(secrets.contentKey, new Uint8Array(await res.arrayBuffer()), imgContext(name));
            if (!plain) throw new SyncError('server', 'An image file on the sync server can’t be read with this key.');
            return plain;
          },
          async upload(name, bytes) {
            await call('PUT', imgPath(name), { body: seal(secrets.contentKey, bytes, imgContext(name)) });
          },
        },
      };
    },
  };
}

/**
 * Checks that `server` answers now as a Notit sync server – and, with `create`, that it takes new sync keys – before
 * the app shows new words or asks for them. Throws SyncError: invalid-address, offline, not-a-server, closed.
 */
export async function checkServer(server: string, o: { create?: boolean; fetch?: typeof fetch; timeoutMs?: number } = {}) {
  const address = normalizeServer(server);
  if ('error' in address) throw new SyncError('invalid-address', address.error);
  const host = address.url.replace(/^https?:\/\//, '').split('/')[0];
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), o.timeoutMs ?? 15_000);
  let res: Response;
  try {
    res = await doFetch(`${address.url}/v1`, { signal: ctrl?.signal });
  } catch {
    throw new SyncError('offline', `Can’t reach ${host}. Check your connection – sync can only be turned on while the server is reachable.`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.headers.get(SYNC_HEADER)) {
    throw new SyncError('not-a-server', `${host} doesn’t answer like a Notit sync server. Check the address.`);
  }
  let info: { newKeys?: unknown } = {};
  try {
    info = (await res.json()) as { newKeys?: unknown };
  } catch {}
  if (o.create && info.newKeys === false) throw new SyncError('closed', 'This sync server doesn’t take new sync keys.');
}

/**
 * Opens the account of `syncKey` (24 words, see src/lib/syncKey.ts) on `server`. With `create`, a key the server
 * doesn't know yet gets an account (new accounts are rate-limited per network). Throws SyncError: invalid-key,
 * invalid-address, offline, not-a-server, unknown-key (without `create`), rate-limited, closed.
 */
export async function connect(server: string, syncKey: string, o: ConnectOptions = {}): Promise<SyncAccount> {
  const parsed = parseSyncKey(syncKey);
  if ('error' in parsed) throw new SyncError('invalid-key', parsed.error);
  const address = normalizeServer(server);
  if ('error' in address) throw new SyncError('invalid-address', address.error);
  const secrets = deriveSyncSecrets(parsed.key);
  const http = httpApi(address.url, secrets, o);
  if (o.create) await http.call('POST', '/accounts');
  else await http.call('GET', '/account'); // unknown-key when the server doesn't know it

  // ---------- live: one long-poll per account tells every profile when its head moved ----------
  const headListeners = new Map<string, Set<(head: number) => void>>();
  const listListeners = new Set<() => void>();
  const syncs = new Set<ProfileSync>();
  const [liveMin, liveMax] = o.liveRetryMs ?? [1000, 30_000];
  let live = false;
  let closed = false;
  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  let listVersion: number | undefined;
  const liveAbort = typeof AbortController === 'function' ? new AbortController() : null;

  const wanted = () => !closed && (headListeners.size > 0 || listListeners.size > 0);
  async function liveLoop() {
    let version: number | undefined;
    let wait = liveMin;
    while (wanted()) {
      try {
        const r = await http.json<{ version: number; listVersion: number; notebooks: { id: string; head: number }[] }>(
          await http.call('GET', `/live${version === undefined ? '' : `?known=${version}`}`, { timeoutMs: LIVE_TIMEOUT_MS, signal: liveAbort?.signal }),
        );
        wait = liveMin;
        if (!wanted()) break;
        version = r.version;
        for (const nb of r.notebooks) for (const l of headListeners.get(nb.id) ?? []) l(nb.head);
        if (listVersion !== undefined && r.listVersion !== listVersion) for (const l of listListeners) l();
        listVersion = r.listVersion;
      } catch {
        // Offline or refused: the profile syncs say so themselves. Try again, waiting longer each time.
        version = undefined;
        if (!wanted()) break;
        await new Promise<void>((done) => (liveTimer = setTimeout(done, wait)));
        wait = Math.min(wait * 2, liveMax);
      }
    }
    live = false;
  }
  const ensureLive = () => {
    if (live || !wanted()) return;
    live = true;
    void liveLoop();
  };

  const profileResult = (n: { id: string; name: string; head: number }): RemoteProfile => ({
    id: n.id,
    name: http.openName(n.id, n.name),
    head: n.head,
  });
  const checkId = (id: string) => {
    if (!/^[0-9a-f]{32}$/.test(id)) throw new SyncError('gone', 'This profile id isn’t valid.');
  };

  return {
    server: address.url,
    accountId: secrets.accountId,
    async listProfiles() {
      const r = await http.json<{ notebooks: { id: string; name: string; head: number }[] }>(
        await http.call('GET', '/notebooks'),
      );
      return r.notebooks.map(profileResult);
    },
    async createRemoteProfile(name, id = newProfileId()) {
      checkId(id);
      await http.call('PUT', `/notebooks/${id}`, { body: http.sealName(id, name) });
      return { id, name, head: 0 };
    },
    async renameRemoteProfile(id, name) {
      checkId(id);
      await http.call('PUT', `/notebooks/${id}`, { body: http.sealName(id, name) });
    },
    async deleteRemoteProfile(id) {
      checkId(id);
      await http.call('DELETE', `/notebooks/${id}`);
    },
    async usage() {
      return http.json<Usage>(await http.call('GET', '/account'));
    },
    async deleteAccount() {
      await http.call('DELETE', '/account');
    },
    syncProfile(id, store, options) {
      checkId(id);
      const api: ProfileApi = {
        ...http.profile(id),
        onHead(listener) {
          if (!headListeners.has(id)) headListeners.set(id, new Set());
          headListeners.get(id)!.add(listener);
          ensureLive();
          return () => {
            const set = headListeners.get(id);
            set?.delete(listener);
            if (set && !set.size) headListeners.delete(id);
          };
        },
      };
      const s = startProfileSync(api, store, options);
      const handle: ProfileSync = {
        kick: s.kick,
        stop() {
          syncs.delete(handle);
          s.stop();
        },
      };
      syncs.add(handle);
      return handle;
    },
    onProfilesChanged(listener) {
      listListeners.add(listener);
      ensureLive();
      return () => listListeners.delete(listener);
    },
    close() {
      closed = true;
      if (liveTimer) clearTimeout(liveTimer);
      liveAbort?.abort();
      for (const s of [...syncs]) s.stop();
      listListeners.clear();
      headListeners.clear();
    },
  };
}
