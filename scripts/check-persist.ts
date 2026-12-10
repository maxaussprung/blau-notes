/**
 * Saving on web and desktop (src/data/persist.web.ts), on a fake IndexedDB persister (scripts/model-test/hooks.mjs
 * routes TinyBase's to globalThis): notes that can't be read or written stop the start instead of starting empty
 * (the welcome space would be saved over them); fast typing never builds a queue of saves, and the newest content
 * is always at most one write away; leaving the page, closing the desktop window and "save now" (before an update)
 * write what is pending; edits whose save never finished (the page went away) come back from the localStorage
 * journal at the next start; what other windows save is merged in by stamp, never loaded over newer edits (the fake
 * persister's startAutoLoad acts like TinyBase's, which puts the saved copy in place of the notes).
 *
 *   npm run test:persist
 */
import { createMergeableStore } from 'tinybase';
import { localStore } from '@/data/local';
import { store } from '@/data/store';
import { saveNow, startPersistence } from '../src/data/persist.web';
import { installBrowserGlobals } from './olddata/fakeIndexedDb.ts';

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
  written: unknown[]; // the notes as stored (mergeable content) after each finished save
  killed: boolean; // the page went away: saves in flight never land
};
let persisters: Fake[] = [];
let setup: {
  loadError?: unknown;
  saveError?: unknown;
  saveMs?: number;
  loadingMs?: number;
  stored?: unknown;
  /** Saves of the notes land in `stored`, as in one database that every window reads. */
  shared?: boolean;
  pollMs?: number;
} = {};
g.__createIndexedDbPersister = (s: any, name: string, _interval: unknown, onIgnoredError: (e: unknown) => void) => {
  const p: Fake = { name, saves: [], inFlight: 0, maxInFlight: 0, destroyed: false, status: 0, statusAtSave: [], written: [], killed: false };
  persisters.push(p);
  const load = async () => {
    if (setup.loadError) onIgnoredError(setup.loadError);
    if (setup.stored && name === 'notit') s.setMergeableContent(setup.stored);
    if (setup.loadingMs) {
      p.status = 1;
      setTimeout(() => (p.status = 0), setup.loadingMs);
    }
  };
  return {
    getStatus: () => p.status,
    load,
    // As TinyBase's: load, then look at what is stored every interval and, when it changed, load it again.
    async startAutoLoad() {
      await load();
      let seen = JSON.stringify(setup.stored);
      const timer = setInterval(() => {
        if (p.destroyed) return clearInterval(timer);
        const now = JSON.stringify(setup.stored);
        if (now === seen || name !== 'notit') return;
        seen = now;
        void load();
      }, setup.pollMs ?? 1000);
    },
    async save() {
      p.inFlight++;
      p.maxInFlight = Math.max(p.maxInFlight, p.inFlight);
      const snapshot = JSON.stringify({ ...s.getTables(), values: s.getValues() });
      const content = s.isMergeable?.() ? JSON.parse(JSON.stringify(s.getMergeableContent())) : undefined;
      p.statusAtSave.push(p.status);
      await sleep(setup.saveMs ?? 5);
      p.inFlight--;
      if (p.killed) return;
      if (setup.saveError) return onIgnoredError(setup.saveError);
      p.saves.push(snapshot);
      p.written.push(content);
      if (setup.shared && name === 'notit') setup.stored = content;
    },
    destroy() {
      p.destroyed = true;
    },
  };
};
const notes = () => persisters.find((p) => p.name === 'notit')!;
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
// An IndexedDB with nothing in it: saves of the notes go through the fake persister above (TinyBase's own save
// creates the database); merging saves on a real one are checked in check-notebooks.ts.
const [win, doc] = [g.window, g.document];
g.indexedDB = idb ?? installBrowserGlobals().indexedDB;
[g.window, g.document] = [win, doc];

reset({ loadError: Object.assign(new Error('The database is broken'), { name: 'UnknownError' }) });
eq('unreadable notes: the start fails', await startFails(), 'The database is broken');
eq('unreadable notes: nothing was written', persisters.map((p) => p.saves.length), [0, 0]);

reset({ saveError: new Error('QuotaExceededError') });
eq('nothing can be written: the start fails', await startFails(), 'QuotaExceededError');

reset({ loadError: Object.assign(new Error('no store yet'), { name: 'NotFoundError' }) });
const fresh = await startPersistence();
eq('a brand-new database (no object stores) is not a failure', persisters.slice(0, 2).map((p) => p.destroyed), [false, false]);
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
eq('device-local values are saved', JSON.parse(persisters.find((q) => q.name === 'notit-local')!.saves.at(-1)!).values.syncUser, 'max');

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

// ---------- the page goes away while a save is in flight: the journal keeps the letters ----------

const ls = new Map<string, string>();
g.localStorage = {
  get length() {
    return ls.size;
  },
  key: (i: number) => [...ls.keys()][i] ?? null,
  getItem: (k: string) => ls.get(k) ?? null,
  setItem: (k: string, v: string) => void ls.set(k, String(v)),
  removeItem: (k: string) => void ls.delete(k),
};
const journals = () => [...ls.keys()].filter((k) => k.startsWith('notit-unsaved:'));
const title = () => store.getCell('pages', 'space', 'title');

reset({ saveMs: 30 });
let page1 = await startPersistence();
store.setRow('pages', 'space', { title: '' }); // "New space"
await saveNow();
eq('saved: nothing left in the journal', journals().map((k) => ls.get(k)), []);
for (const ch of 'Work') store.setCell('pages', 'space', 'title', `${title()}${ch}`); // typed at once
eq('typing: the journal holds the edits not yet written', journals().length, 1);
// The page goes away: the save in flight (the first letter) never finishes, no new one starts.
let stored = notes().written.at(-1);
notes().killed = true;
page1.destroy();
reset({ saveMs: 5, stored });
eq('the page went away: storage has only the empty title', (stored as any)[0][0].pages[0].space[0].title[0], '');
let page2 = await startPersistence();
eq('next start: every letter is back', title(), 'Work');
eq('next start: and written to storage', (notes().written.at(-1) as any)[0][0].pages[0].space[0].title[0], 'Work');
eq('next start: the journal is gone once written', journals(), []);
page2.destroy();

// An old journal never wins over something newer in storage (merged by each cell's stamp).
reset({ saveMs: 30 });
page1 = await startPersistence();
store.setRow('pages', 'space', { title: 'Old' });
const oldJournal = [...ls.entries()].find(([k]) => k.startsWith('notit-unsaved:'))!;
await saveNow();
store.setCell('pages', 'space', 'title', 'Newer');
await saveNow();
stored = notes().written.at(-1);
page1.destroy();
ls.set(oldJournal[0], oldJournal[1]); // left behind (e.g. localStorage was full when it should have been cleared)
reset({ stored });
page2 = await startPersistence();
eq('an old journal: the newer saved title stays', title(), 'Newer');
eq('an old journal: removed after the start', journals(), []);
page2.destroy();

// Only this session's edits are journaled – what comes from storage, another tab or sync is kept there.
reset({ saveMs: 30 });
page1 = await startPersistence();
const other = createMergeableStore('other-device');
other.setRow('pages', 'synced', { title: 'from another device' });
store.applyMergeableChanges(other.getMergeableContent());
eq('merged-in changes are not journaled', journals(), []);
await saveNow();
page1.destroy();

// A broken journal entry doesn't stop the start.
reset();
ls.set('notit-unsaved:broken', '{not json');
page2 = await startPersistence();
eq('a broken journal: the start goes on, the entry is removed', journals(), []);
page2.destroy();
delete g.localStorage;

// ---------- other windows' saves are merged in, never loaded over newer edits ----------

// One database for every window: each save lands in it, and every window looks at it now and then. What it finds is
// a moment old – this window's own last save, written while more keys were typed. Loading that over the notes (as
// TinyBase's auto-load does) cut the text; merging by stamp keeps every key.
reset({ shared: true, saveMs: 25, pollMs: 5 });
const typing = await startPersistence(undefined, 5);
const typed = 'the quick brown fox jumps over the lazy dog';
const shrinks: string[] = [];
let lastText = '';
const textListener = store.addCellListener('blocks', 'b', 'text', (_s, _t, _r, _c, text) => {
  if (!String(text).startsWith(lastText)) shrinks.push(`${lastText} → ${text}`);
  lastText = String(text);
});
for (let i = 1; i <= typed.length; i++) {
  store.setRow('blocks', 'b', { text: typed.slice(0, i) });
  await sleep(3);
}
await Promise.race([saveNow(), sleep(1000)]); // bounded: loading over the notes kept saving and loading again
await sleep(30);
eq('typing while windows look at the saved notes: the text never steps back', shrinks, []);
eq('typing while windows look at the saved notes: every key is there', store.getCell('blocks', 'b', 'text'), typed);
eq('typing while windows look at the saved notes: and saved', (setup.stored as any)[0][0].blocks[0].b[0].text[0], typed);

// An older saved copy (e.g. read before the last save landed) changes nothing.
setup.stored = notes().written[1];
await sleep(30);
eq('an older saved copy: the newer text stays', store.getCell('blocks', 'b', 'text'), typed);

// Another window of the same notebook saved an edit: it is merged in, this window's text stays.
const otherWindow = createMergeableStore('other-window');
otherWindow.setMergeableContent(notes().written.at(-1) as any);
otherWindow.setRow('blocks', 'x', { text: 'from the other window' });
setup.stored = otherWindow.getMergeableContent();
await sleep(30);
eq('another window’s save: its edit arrives', store.getCell('blocks', 'x', 'text'), 'from the other window');
eq('another window’s save: this window’s text stays', store.getCell('blocks', 'b', 'text'), typed);
store.delListener(textListener);
typing.destroy();
const looks = persisters.filter((q) => q.name === 'notit').length;
setup.stored = createMergeableStore('third').setRow('blocks', 'y', { text: 'late' }).getMergeableContent();
await sleep(30);
eq('destroy: no more looks at the saved notes', [store.hasRow('blocks', 'y'), persisters.filter((q) => q.name === 'notit').length], [false, looks]);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
