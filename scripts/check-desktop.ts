/**
 * Desktop and browser glue that still decides something, on fake Tauri / DOM objects:
 * - src/lib/openUrl.ts: only safe links open (system browser in the desktop app), and a failure never logs the address.
 * - src/lib/desktop.ts: native-menu detection, the context menu kept for text, Edit → Undo / Redo routing.
 * - src/lib/updater.ts: manual vs automatic checks, "Later", and notes saved BEFORE an update installs.
 * - src/lib/images.web.ts: picked images are downscaled to at most 1600 px, small ones kept as they are.
 *
 *   npm run test:desktop
 */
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
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---------- a desktop app window on macOS ----------

const log: string[] = [];
const menuListeners: Record<string, (e: { payload: unknown }) => void> = {};
let invokeAnswer: Record<string, () => Promise<unknown>> = {};
const docListeners: Record<string, (e: any) => void> = {};
const head: { textContent: string }[] = [];
g.window = {
  __TAURI__: {
    opener: { openUrl: async (u: string) => void log.push(`opener ${u}`) },
    event: {
      listen: async (name: string, h: (e: { payload: unknown }) => void) => {
        menuListeners[name] = h;
        return () => void log.push(`unlisten ${name}`);
      },
    },
    core: { invoke: (cmd: string) => (invokeAnswer[cmd] ?? (async () => null))() },
    app: { getVersion: async () => '0.1.40' },
  },
  getSelection: () => ({ isCollapsed: g.__selectionCollapsed ?? true }),
};
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }, configurable: true });
g.document = {
  createElement: (tag: string) => ({ tag, textContent: '' }),
  head: { appendChild: (el: { textContent: string }) => head.push(el) },
  addEventListener: (t: string, l: (e: any) => void) => (docListeners[t] = l),
  execCommand: (c: string) => void log.push(`execCommand ${c}`),
};

const { isDesktopApp, openUrl } = await import('@/lib/openUrl');
const D = await import('@/lib/desktop');
const U = await import('@/lib/updater');

eq('desktop: detected from window.__TAURI__', isDesktopApp, true);
eq('desktop on macOS: overlay title bar, native menu', [D.isMacDesktopApp, D.hasNativeMenu, D.dragRegion], [true, true, { tauriDragRegion: '' }]);
eq('webData: data-* attributes only when given', [D.webData({ a: 'b' }), D.webData(undefined)], [{ dataSet: { a: 'b' } }, {}]);

// ---------- links ----------

const errors: string[] = [];
const realError = console.error;
console.error = (m: string) => void errors.push(m);
for (const u of ['https://example.com/a', 'mailto:me@example.com', 'www.example.com', 'javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '', 'relative/path']) {
  await openUrl(u);
}
eq('links: only http(s) / mailto / www open, in the system browser', log.splice(0), ['opener https://example.com/a', 'opener mailto:me@example.com', 'opener https://www.example.com']);
g.window.__TAURI__.opener.openUrl = async (u: string) => {
  throw new Error(`no handler for ${u}`);
};
await openUrl('https://private.example.com/secret');
g.window.__TAURI__.opener.openUrl = (u: string) => {
  throw new Error(`sync failure ${u}`);
};
await openUrl('https://private.example.com/secret');
console.error = realError;
eq('links: a failure is reported without the address', errors, ['Could not open link: no handler for <url>', 'Could not open link: sync failure <url>']);

// ---------- window feel ----------

D.installCursorStyles();
D.installDesktopFeel();
eq('styles: pointer rules and desktop CSS installed', [head.length, head[0].textContent.includes('cursor: default'), head[1].textContent.includes('user-select: none')], [2, true, true]);
const contextMenu = (target: object | null) => {
  let prevented = false;
  docListeners.contextmenu({ target, preventDefault: () => (prevented = true) });
  return prevented;
};
const el = (isText: boolean) => ({ closest: (sel: string) => (isText && sel.includes('textarea') ? {} : null) });
eq('context menu: hidden on chrome', contextMenu(el(false)), true);
eq('context menu: kept on text (copy, paste, spelling)', contextMenu(el(true)), false);
g.__selectionCollapsed = false;
eq('context menu: kept while text is selected anywhere', contextMenu(el(false)), false);
g.__selectionCollapsed = true;
eq('context menu: no target → hidden', contextMenu(null), true);

menuListeners.menu({ payload: 'undo' });
eq('Edit → Undo with no editor open: the field’s own undo', log.splice(0), ['execCommand undo']);
const history: string[] = [];
const release = D.setHistoryMenuHandler((d) => void history.push(d));
menuListeners.menu({ payload: 'redo' });
menuListeners.menu({ payload: 'settings' }); // not an edit action
eq('Edit → Redo with the editor open: the editor’s history', [history, log.splice(0)], [['redo'], []]);
const other = D.setHistoryMenuHandler(() => void history.push('other'));
release(); // an old release doesn't remove the newer handler
menuListeners.menu({ payload: 'undo' });
eq('history handler: a stale release keeps the current one', history.at(-1), 'other');
other();
menuListeners.menu({ payload: 'undo' });
eq('history handler: released → back to the field', log.splice(0), ['execCommand undo']);

const actions: string[] = [];
const stopMenu = D.onMenuAction((a) => void actions.push(a));
menuListeners.menu({ payload: 'new-page' });
stopMenu();
await tick();
eq('menu actions: delivered, and unlistened on stop', [actions, log.splice(0)], [['new-page'], ['unlisten menu']]);

// ---------- updates ----------

// The state is read the way the app reads it: through useUpdateState, here on React's server renderer.
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const state = () => {
  let s: any;
  const Probe = () => {
    s = U.useUpdateState();
    return null;
  };
  renderToStaticMarkup(createElement(Probe));
  return s;
};
const kind = () => state().kind;

await U.checkForUpdate(false);
eq('automatic check, nothing new: stays quiet', state(), { kind: 'idle' });
await U.checkForUpdate(true);
eq('manual check, nothing new: “up to date” with the version', state(), { kind: 'latest', version: '0.1.40' });

invokeAnswer.check_update = async () => {
  throw new Error('error sending request for url (https://github.com/…)');
};
await U.checkForUpdate(false);
eq('automatic check offline: stays quiet', kind(), 'latest');
await U.checkForUpdate(true);
eq('manual check offline: a plain message', state(), { kind: 'error', message: 'Couldn’t reach the update server. Check your internet connection and try again.' });
invokeAnswer.check_update = async () => {
  throw 'something odd';
};
await U.checkForUpdate(true);
eq('manual check, other error: its text', state(), { kind: 'error', message: 'something odd' });

invokeAnswer.check_update = async () => ({ version: '0.1.41', notes: null });
await U.checkForUpdate(false);
eq('automatic check finds an update', state(), { kind: 'available', version: '0.1.41' });
U.dismissUpdate();
eq('“Later” hides it', kind(), 'idle');
await U.checkForUpdate(false);
eq('…the automatic check doesn’t bring the same version back', kind(), 'idle');
await U.checkForUpdate(true);
eq('…a manual check does', state(), { kind: 'available', version: '0.1.41' });

// The notes can't be saved: nothing is installed (the app would restart over unsaved notes).
let installs = 0;
g.__saveNow = async () => {
  throw new Error('disk full');
};
invokeAnswer.install_update = async () => void installs++;
await U.installUpdate();
eq('install, save fails: not installed, the error is shown', [installs, state()], [0, { kind: 'error', message: 'disk full' }]);

// The download can't be verified.
await U.checkForUpdate(true);
g.__saveNow = async () => {};
invokeAnswer.install_update = async () => {
  throw new Error('Invalid signature for the update');
};
await U.installUpdate();
eq('install, bad signature: a plain message', state(), { kind: 'error', message: 'The download couldn’t be verified, so it wasn’t installed.' });
log.splice(0);

// Installing: the notes are saved first, then the update installs; progress is shown.
await U.checkForUpdate(true);
let saved = false;
g.__saveNow = async () => {
  await tick();
  saved = true;
  log.push('saveNow');
};
const progress: unknown[] = [];
invokeAnswer.install_update = async () => {
  log.push(`install (notes saved: ${saved})`);
  menuListeners['update-progress']({ payload: 0.5 });
  progress.push(state());
};
const installing = U.installUpdate();
eq('install: shows installing at once', state(), { kind: 'installing', version: '0.1.41', progress: null });
await installing;
eq('install: notes saved before installing', log.splice(0), ['saveNow', 'install (notes saved: true)', 'unlisten update-progress']);
eq('install: progress is shown', progress, [{ kind: 'installing', version: '0.1.41', progress: 0.5 }]);
await U.checkForUpdate(true);
eq('install: no check while installing', kind(), 'installing');
U.dismissUpdate();
eq('install: “Later” can’t interrupt it', kind(), 'installing');
await U.installUpdate();
eq('install: only once', log.splice(0), []);

// ---------- images (web / desktop) ----------

const I = await import('../src/lib/images.web');
type Img = { width: number; height: number; onload?: () => void; onerror?: () => void; src?: string };
let nextImage: { width: number; height: number } | 'broken' = { width: 800, height: 400 };
g.window.Image = class {
  width = 0;
  height = 0;
  onload?: () => void;
  onerror?: () => void;
  set src(_v: string) {
    queueMicrotask(() => {
      if (nextImage === 'broken') return this.onerror?.();
      Object.assign(this, nextImage);
      this.onload?.();
    });
  }
} as unknown as new () => Img;
const drawn: number[][] = [];
g.document.createElement = (tag: string) =>
  tag === 'canvas'
    ? {
        width: 0,
        height: 0,
        getContext() {
          return { drawImage: (_i: unknown, x: number, y: number, w: number, h: number) => void drawn.push([w, h]) };
        },
        toDataURL(type: string, q: number) {
          return `data:${type};q=${q};scaled`;
        },
      }
    : { tag, textContent: '' };
let picked: { canceled: boolean; assets?: { uri: string }[] | null } = { canceled: true, assets: null };
g.__imagePicker = async () => picked;
g.fetch = async (uri: string) => ({ blob: async () => ({ uri }) });
g.FileReader = class {
  result = '';
  onload?: () => void;
  onerror?: (e: unknown) => void;
  readAsDataURL(b: { uri: string }) {
    this.result = `data:image/png;base64,from(${b.uri})`;
    queueMicrotask(() => this.onload?.());
  }
};

eq('image: cancelled → nothing', await I.pickImage(), null);
picked = { canceled: false, assets: [] };
eq('image: no assets → nothing', await I.pickImage(), null);
picked = { canceled: false, assets: [{ uri: 'data:image/png;base64,small' }] };
eq('image: a small one is kept as it is', await I.pickImage(), { src: 'data:image/png;base64,small', aspect: 2 });
nextImage = { width: 4000, height: 3000 };
picked = { canceled: false, assets: [{ uri: 'blob:http://localhost/123' }] };
eq('image: a big one is downscaled to 1600 px as JPEG', [await I.pickImage(), drawn.splice(0)], [{ src: 'data:image/jpeg;q=0.85;scaled', aspect: 4 / 3 }, [[1600, 1200]]]);
nextImage = { width: 100, height: 100 };
picked = { canceled: false, assets: [{ uri: 'data:image/png;base64,' + 'A'.repeat(1_600_000) }] };
eq('image: small but heavy (> 1.5 MB) is re-encoded at its size', [(await I.pickImage())?.src, drawn.splice(0)], ['data:image/jpeg;q=0.85;scaled', [[100, 100]]]);
nextImage = 'broken';
picked = { canceled: false, assets: [{ uri: 'data:image/png;base64,broken' }] };
eq('image: one that can’t be decoded is kept, with a default shape', await I.pickImage(), { src: 'data:image/png;base64,broken', aspect: 1.5 });
eq('image: web sources resolve to themselves', I.resolveImage('data:x'), 'data:x');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
