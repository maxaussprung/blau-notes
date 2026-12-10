import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ts = createRequire(ROOT + 'package.json')('typescript');

const stub = (src) => 'data:text/javascript,' + encodeURIComponent(src);
const STUBS = {
  // A check can set globalThis.__rn (see scripts/check-app-info.ts, check-inline-render.tsx): the platform, window,
  // colour scheme, how Text / View render, where Linking.openURL goes.
  'react-native': stub(`
    const rn = () => globalThis.__rn ?? {};
    export const Platform = {
      get OS() { return rn().OS ?? 'web'; }, get Version() { return rn().Version ?? 0; },
      select: (o) => ('web' in o ? o.web : o.default),
    };
    export const useColorScheme = () => 'light';
    export const Linking = { openURL: async (url) => rn().openURL?.(url) };
    export const Dimensions = { get: () => rn().window ?? { width: 1280, height: 800 } };
    export const Appearance = { getColorScheme: () => rn().scheme ?? 'light' };
    export const PixelRatio = { roundToNearestPixel: (x) => Math.round(x * 2) / 2 };
    export const useWindowDimensions = () => ({ fontScale: 1, scale: 2, ...(rn().window ?? { width: 1280, height: 800 }) });
    export const Text = (p) => rn().Text(p);
    export const View = (p) => rn().View(p);`),
  'tinybase/ui-react': stub(`export const useCell = () => undefined;`),
  'expo-constants': stub(`export default { get expoConfig() { return globalThis.__rn?.expoConfig ?? { version: '0.0.0-test' }; } };`),
  'expo-router': stub(`export const router = { push: (p) => (globalThis.__routerPushes ??= []).push(p) };`),
  'expo-image-picker': stub(`export const launchImageLibraryAsync = (...a) => globalThis.__imagePicker(...a); export const UIImagePickerPreferredAssetRepresentationMode = { Automatic: 'automatic', Compatible: 'compatible', Current: 'current' };`),
  // The phone's random numbers (src/lib/cryptoPolyfill.ts): check-native-files.ts answers through globalThis.
  'expo-crypto': stub(`export const getRandomValues = (a) => globalThis.__expoGetRandomValues(a);`),
  // The page mark (react-native-svg doesn't load in Node).
  '@/ui/icons': stub(`export const PageIcon = () => null;`),
  // Updater: "save before installing" goes to globalThis.__saveNow (persist.web.ts is checked on its own).
  '@/data/persist': stub(`export const saveNow = () => (globalThis.__saveNow ?? (async () => {}))();`),
  // The web persister talks to IndexedDB: a check puts a fake in globalThis (check-persist.ts).
  'tinybase/persisters/persister-indexed-db': stub(`export const createIndexedDbPersister = (...a) => globalThis.__createIndexedDbPersister(...a);`),
  // The device's image file store (src/lib/imageStore.ts, which needs expo-file-system): none, as if images weren't
  // synced, until a check sets one with globalThis.__setImageStore (check-sync.ts). check-native-files.ts loads the real one.
  '@/lib/imageStore': stub(`export let imageStore = null; globalThis.__setImageStore = (s) => { imageStore = s; };`),
  // A check can put a real backupIO module (e.g. backupIO.web.ts on a fake IndexedDB) or just some functions in
  // globalThis.__backupIO – looked up on every call, so a check can swap them as it goes (check-data.ts); otherwise
  // these in-memory defaults are used. globalThis.__setBackupFolderKind changes the folder kind.
  '@/lib/backupIO': stub(`
    const use = (name, fallback) => (...args) => (globalThis.__backupIO?.[name] ?? fallback)(...args);
    export const collectImages = use('collectImages', async () => ({}));
    export const prepareImport = use('prepareImport', async (b) => b.tables);
    export const saveSafetyBackup = use('saveSafetyBackup', async () => ({ ok: true, location: 'memory' }));
    export const exportFile = use('exportFile', async () => ({ ok: true, location: 'memory' }));
    export const writeToBackupFolder = use('writeToBackupFolder', async () => ({ ok: true, location: 'memory' }));
    export let folderKind = globalThis.__backupIO?.folderKind ?? 'fixed';
    globalThis.__setBackupFolderKind = (kind) => { folderKind = kind; };
    export const backupFolderReady = use('backupFolderReady', async () => true);
    export const chooseFolder = use('chooseFolder', async () => null);
    export const requestFolderPermission = use('requestFolderPermission', async () => true);
    export const currentFolderLabel = use('currentFolderLabel', () => '');
    export const pickFile = use('pickFile', async () => null);
    export const keepPreUpdateCopy = use('keepPreUpdateCopy', async () => ({ ok: false, reason: 'not here' }));
    export const readPreUpdateCopy = use('readPreUpdateCopy', async () => null);`),
  // For check-backup-folder.ts, which runs the real backupIO files against an in-memory folder.
  // check-native-files.ts answers the picker and records shares through globalThis.
  'expo-document-picker': stub(`export async function getDocumentAsync(o) { return globalThis.__documentPicker?.(o) ?? { canceled: true, assets: null }; }`),
  'expo-sharing': stub(`export async function isAvailableAsync() { return !!globalThis.__share; } export async function shareAsync(...a) { globalThis.__share?.(...a); }`),
  'expo-file-system': stub(`const fs = globalThis.__expoFileSystem ?? {}; export const Directory = fs.Directory; export const File = fs.File; export const Paths = fs.Paths;`),
};

const tryFile = (p) => {
  if (/\.\w+$/.test(p) && existsSync(p)) return p;
  for (const s of ['.ts', '.tsx', '/index.ts']) if (existsSync(p + s)) return p + s;
};

export async function resolve(spec, ctx, next) {
  if (STUBS[spec]) return { url: STUBS[spec], shortCircuit: true };
  if (spec.startsWith('@/')) {
    const f = tryFile(ROOT + 'src/' + spec.slice(2));
    if (f) return { url: pathToFileURL(f).href, shortCircuit: true };
  }
  if ((spec.startsWith('./') || spec.startsWith('../')) && ctx.parentURL?.startsWith('file:')) {
    const f = tryFile(fileURLToPath(new URL(spec, ctx.parentURL)));
    if (f) return { url: pathToFileURL(f).href, shortCircuit: true };
  }
  return next(spec, ctx);
}

export async function load(url, ctx, next) {
  if (url.startsWith('file:') && /\.tsx?$/.test(url)) {
    const path = fileURLToPath(url);
    const out = ts.transpileModule(readFileSync(path, 'utf8'), {
      fileName: path,
      // Inline source maps: coverage (npm run coverage) maps back to the .ts lines.
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, inlineSourceMap: true },
    });
    return { format: 'module', source: out.outputText, shortCircuit: true };
  }
  return next(url, ctx);
}
