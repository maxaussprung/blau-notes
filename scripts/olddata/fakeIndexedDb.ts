/**
 * A small in-memory IndexedDB – just what TinyBase's IndexedDB persister uses (open with upgrade, transactions,
 * put / getAll / getAllKeys / delete on key-path stores) and deleting a database – so the app's real
 * `src/data/persist.web.ts` can run in Node. Like a browser, opening a database that doesn't exist without a version creates an empty one (version 1,
 * no object stores) and a transaction on a missing store throws a `NotFoundError`. Values are structured-cloned.
 *
 * `dump()` / `load()` turn the databases into plain JSON: that is the "persisted store" fixture format of
 * scripts/fixtures/versions/<tag>/indexeddb.json.
 */

type Db = { version: number; stores: Map<string, { keyPath: string; rows: Map<string, unknown> }> };
export type IdbDump = Record<string, { version: number; stores: Record<string, { keyPath: string; rows: unknown[] }> }>;

type Req = {
  result?: unknown;
  error?: unknown;
  onsuccess?: (() => void) | null;
  onerror?: (() => void) | null;
  onupgradeneeded?: (() => void) | null;
  onblocked?: (() => void) | null;
};

const later = (fn: () => void) => setTimeout(fn, 0);

function createFakeIndexedDb() {
  const dbs = new Map<string, Db>();

  function connection(name: string) {
    const db = dbs.get(name)!;
    let upgrading = false;
    const conn = {
      onversionchange: null as unknown,
      get objectStoreNames() {
        return [...db.stores.keys()];
      },
      close() {},
      createObjectStore(store: string, opts: { keyPath: string }) {
        if (!upgrading) throw new DOMException('Not in an upgrade', 'InvalidStateError');
        if (db.stores.has(store)) throw new DOMException(`${store} exists`, 'ConstraintError');
        db.stores.set(store, { keyPath: opts.keyPath, rows: new Map() });
      },
      transaction(names: string | string[], mode = 'readonly') {
        const list = typeof names === 'string' ? [names] : names;
        for (const n of list) if (!db.stores.has(n)) throw new DOMException(`No object store ${n}`, 'NotFoundError');
        let pending = 0;
        let done = false;
        const tx = {
          oncomplete: null as null | (() => void),
          onerror: null as null | (() => void),
          onabort: null as null | (() => void),
          objectStore(n: string) {
            if (!list.includes(n)) throw new DOMException(`${n} not in transaction`, 'NotFoundError');
            const s = db.stores.get(n)!;
            const run = (fn: () => unknown, write = false): Req => {
              if (done) throw new DOMException('Transaction finished', 'TransactionInactiveError');
              if (write && mode !== 'readwrite') throw new DOMException('Read-only transaction', 'ReadOnlyError');
              const req: Req = {};
              pending++;
              later(() => {
                req.result = fn();
                pending--;
                req.onsuccess?.();
                later(finish);
              });
              return req;
            };
            const sortedKeys = () => [...s.rows.keys()].sort();
            return {
              put: (value: Record<string, unknown>) =>
                run(() => {
                  const k = String(value[s.keyPath]);
                  s.rows.set(k, structuredClone(value));
                  return k;
                }, true),
              delete: (k: string) => run(() => void s.rows.delete(k), true),
              getAll: () => run(() => sortedKeys().map((k) => structuredClone(s.rows.get(k)))),
              getAllKeys: () => run(() => sortedKeys()),
            };
          },
        };
        const finish = () => {
          if (done || pending) return;
          done = true;
          tx.oncomplete?.();
        };
        later(() => later(finish)); // a transaction without requests completes too
        return tx;
      },
    };
    return {
      conn,
      upgrade: (fn: () => void) => {
        upgrading = true;
        try {
          fn();
        } finally {
          upgrading = false;
        }
      },
    };
  }

  const indexedDB = {
    open(name: string, version?: number) {
      const req: Req = {};
      later(() => {
        let db = dbs.get(name);
        const wanted = version ?? db?.version ?? 1;
        if (db && wanted < db.version) {
          req.error = new DOMException('Lower version', 'VersionError');
          req.onerror?.();
          return;
        }
        const needsUpgrade = !db || wanted > db.version;
        if (!db) dbs.set(name, (db = { version: 0, stores: new Map() }));
        const { conn, upgrade } = connection(name);
        req.result = conn;
        if (needsUpgrade) {
          db.version = wanted;
          upgrade(() => req.onupgradeneeded?.());
        }
        req.onsuccess?.();
      });
      return req;
    },
    deleteDatabase(name: string) {
      const req: Req = {};
      later(() => {
        dbs.delete(name);
        req.onsuccess?.();
      });
      return req;
    },
  };

  return {
    indexedDB,
    dump(): IdbDump {
      const out: IdbDump = {};
      for (const [name, db] of [...dbs].sort(([a], [b]) => a.localeCompare(b))) {
        out[name] = { version: db.version, stores: {} };
        for (const [s, { keyPath, rows }] of [...db.stores].sort(([a], [b]) => a.localeCompare(b))) {
          out[name].stores[s] = { keyPath, rows: [...rows.keys()].sort().map((k) => structuredClone(rows.get(k))) };
        }
      }
      return out;
    },
    load(dump: IdbDump) {
      dbs.clear();
      for (const [name, { version, stores }] of Object.entries(dump)) {
        const db: Db = { version, stores: new Map() };
        for (const [s, { keyPath, rows }] of Object.entries(stores)) {
          db.stores.set(s, {
            keyPath,
            rows: new Map(rows.map((r) => [String((r as Record<string, unknown>)[keyPath]), structuredClone(r)])),
          });
        }
        dbs.set(name, db);
      }
    },
  };
}

/**
 * Installs the fake IndexedDB plus the bits of `window` / `document` that persist.web.ts touches. Must run before
 * TinyBase's IndexedDB persister is imported (it reads `window` once, when it loads).
 */
export function installBrowserGlobals() {
  const fake = createFakeIndexedDb();
  const noop = () => {};
  const g = globalThis as any;
  g.indexedDB = fake.indexedDB;
  g.window = { indexedDB: fake.indexedDB, addEventListener: noop, removeEventListener: noop };
  g.document = { visibilityState: 'visible', addEventListener: noop, removeEventListener: noop };
  return fake;
}
