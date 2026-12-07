/**
 * Saving on web and desktop (src/data/persist.web.ts), on a fake IndexedDB persister (scripts/model-test/hooks.mjs
 * routes TinyBase's to globalThis): notes that can't be read or written stop the start instead of starting empty
 * (the welcome space would be saved over them); fast typing never builds a queue of saves, and the newest content
 * is always at most one write away; leaving the page, closing the desktop window and "save now" (before an update)
 * write what is pending.
 *
 *   npm run test:persist
 */
import { createMergeableStore } from 'tinybase';
import { localStore } from '@/data/local';
import { store } from '@/data/store';
import { saveNow, startPersistence } from '../src/data/persist.web';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails++;
    console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`);
  } else console.log(`✓ ${name}`);
};
const g = globalThis as any;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- fakes: the page, the window, IndexedDB persisters ----------

type Ev = Record<string, Set<() => void>>;
const docEvents: Ev = {};
const winEvents: Ev = {};
const on = (ev: Ev) => ({
  addEventListener: (t: string, l: () => void) => (ev[t] ??= new Set()).add(l),
  removeEventListener: (t: string, l: () => void) => ev[t]?.delete(l),
});
const fire = (ev: Ev, t: string) => ev[t]?.forEach((l) => l());
g.document = { visibilityState: 'visible', ...on(docEvents) };
g.window = { ...on(winEvents) };

type Fake = {
  name: string;
  saves: string[]; // what each save wrote
  inFlight: number;
  maxInFlight: number;
  destroyed: boolean;
  status: number;
  statusAtSave: number[];
};
let persisters: Fake[] = [];
let setup: { loadError?: unknown; saveError?: unknown; saveMs?: number; loadingMs?: number } = {};
g.__createIndexedDbPersister = (s: any, name: string, _interval: unknown, onIgnoredError: (e: unknown) => void) => {
  const p: Fake = { name, saves: [], inFlight: 0, maxInFlight: 0, destroyed: false, status: 0, statusAtSave: [] };
  persisters.push(p);
  return {
    getStatus: () => p.status,
    async startAutoLoad() {
      if (setup.loadError) onIgnoredError(setup.loadError);
      if (setup.loadingMs) {
        p.status = 1;
        setTimeout(() => (p.status = 0), setup.loadingMs);
      }
    },
    async save() {
      p.inFlight++;
      p.maxInFlight = Math.max(p.maxInFlight, p.inFlight);
      const snapshot = JSON.stringify({ ...s.getTables(), values: s.getValues() });
      p.statusAtSave.push(p.status);
      await sleep(setup.saveMs ?? 5);
      p.inFlight--;
      if (setup.saveError) return onIgnoredError(setup.saveError);
      p.saves.push(snapshot);
    },
    destroy() {
      p.destroyed = true;
    },
  };
};
const notes = () => persisters.find((p) => p.name === 'notes-app')!;
const reset = (s: typeof setup = {}) => {
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  localStore.setValues({});
  persisters = [];
  setup = s;
};
const startFails = async () => {
  try {
    await startPersistence();
    return 'started';
  } catch (e) {
    return String((e as Error)?.message ?? e);
  }
};

// ---------- start-up failures: never start as if empty ----------

reset();
const idb = g.indexedDB;
delete g.indexedDB;
eq('no IndexedDB: the start fails', await startFails(), 'IndexedDB is not available');
eq('no IndexedDB: both persisters released', persisters.map((p) => p.destroyed), [true, true]);
g.indexedDB = idb ?? {};

reset({ loadError: Object.assign(new Error('The database is broken'), { name: 'UnknownError' }) });
eq('unreadable notes: the start fails', await startFails(), 'The database is broken');
eq('unreadable notes: nothing was written', persisters.map((p) => p.saves.length), [0, 0]);

reset({ saveError: new Error('QuotaExceededError') });
eq('nothing can be written: the start fails', await startFails(), 'QuotaExceededError');

reset({ loadError: Object.assign(new Error('no store yet'), { name: 'NotFoundError' }) });
const fresh = await startPersistence();
eq('a brand-new database (no object stores) is not a failure', persisters.map((p) => p.destroyed), [false, false]);
fresh.destroy();

// ---------- saving while typing ----------

reset({ saveMs: 30 });
const p = await startPersistence();
const initialSaves = notes().saves.length;
eq('start: writes once right away', initialSaves, 1);
for (let i = 0; i < 40; i++) {
  store.setRow('blocks', 'b', { text: `typed ${i}` });
  await sleep(2);
}
await saveNow();
const after = notes();
eq('typing: never more than one save at a time', after.maxInFlight, 1);
eq('typing: far fewer saves than keystrokes', after.saves.length - initialSaves < 10, true);
eq('typing: the last save holds the newest text', JSON.parse(after.saves.at(-1)!).blocks.b.text, 'typed 39');
const n = after.saves.length;
store.transaction(() => {}); // a transaction that changes nothing
await sleep(50);
eq('an empty transaction writes nothing', notes().saves.length, n);

// The device-local store (sync settings) is saved too.
localStore.setValue('syncUser', 'max');
await saveNow();
eq('device-local values are saved', JSON.parse(persisters.find((q) => q.name === 'notes-app-local')!.saves.at(-1)!).values.syncUser, 'max');

// Leaving the page writes what is pending at once.
for (const [what, leave] of [
  ['pagehide', () => fire(winEvents, 'pagehide')],
  ['beforeunload', () => fire(winEvents, 'beforeunload')],
  ['switching away (hidden)', () => { g.document.visibilityState = 'hidden'; fire(docEvents, 'visibilitychange'); g.document.visibilityState = 'visible'; }],
] as const) {
  store.setRow('blocks', 'b', { text: `before ${what}` });
  leave();
  await saveNow();
  eq(`leaving (${what}): the newest text is written`, JSON.parse(notes().saves.at(-1)!).blocks.b.text, `before ${what}`);
}
const quiet = notes().saves.length;
fire(winEvents, 'pagehide');
await sleep(50);
eq('leaving with nothing pending writes nothing', notes().saves.length, quiet);

p.destroy();
eq('destroy: page listeners removed', [winEvents.pagehide.size, winEvents.beforeunload.size, docEvents.visibilitychange.size], [0, 0, 0]);
store.setRow('blocks', 'b', { text: 'after destroy' });
await saveNow();
await sleep(50);
eq('destroy: no more saves', notes().saves.length, quiet);

// ---------- a save waits until loading has finished ----------

reset({ loadingMs: 60 });
const t0 = Date.now();
const loading = await startPersistence();
eq('loading: no write while TinyBase is still loading', notes().statusAtSave, [0]);
eq('loading: the start waits for it', Date.now() - t0 >= 50, true);
loading.destroy();

// ---------- desktop: closing the window waits for the save ----------

reset({ saveMs: 20 });
let closeHandler: (() => Promise<void>) | undefined;
let unlistened = false;
g.window.__TAURI__ = {
  window: {
    getCurrentWindow: () => ({
      onCloseRequested: async (h: () => Promise<void>) => {
        closeHandler = h;
        return () => (unlistened = true);
      },
    }),
  },
};
const desk = await startPersistence();
await sleep(0);
store.setRow('blocks', 'b', { text: 'typed just before closing' });
await closeHandler!();
eq('closing the window: written before it closes', JSON.parse(notes().saves.at(-1)!).blocks.b.text, 'typed just before closing');
desk.destroy();
eq('closing the window: listener released on destroy', unlistened, true);
delete g.window.__TAURI__;

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
