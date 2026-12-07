import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ts = createRequire(ROOT + 'package.json')('typescript');

const stub = (src) => 'data:text/javascript,' + encodeURIComponent(src);
const STUBS = {
  'react-native': stub(`export const Platform = { OS: 'web', select: (o) => ('web' in o ? o.web : o.default) }; export const useColorScheme = () => 'light'; export const Linking = { openURL: async () => {} };`),
  'tinybase/ui-react': stub(`export const useCell = () => undefined;`),
  // A check can swap any of these for its own through globalThis.__backupIO (see scripts/check-data.ts), and the
  // folder kind through globalThis.__setBackupFolderKind.
  '@/lib/backupIO': stub(`
    const use = (name, fallback) => (...args) => (globalThis.__backupIO?.[name] ?? fallback)(...args);
    export const collectImages = use('collectImages', async () => ({}));
    export const prepareImport = use('prepareImport', async (b) => b.tables);
    export const saveSafetyBackup = use('saveSafetyBackup', async () => ({ ok: true, location: 'memory' }));
    export const exportFile = use('exportFile', async () => ({ ok: true, location: 'memory' }));
    export const writeToBackupFolder = use('writeToBackupFolder', async () => ({ ok: true, location: 'memory' }));
    export let folderKind = 'fixed';
    globalThis.__setBackupFolderKind = (kind) => { folderKind = kind; };
    export const backupFolderReady = use('backupFolderReady', async () => true);
    export const chooseFolder = use('chooseFolder', async () => null);
    export const requestFolderPermission = use('requestFolderPermission', async () => true);
    export const currentFolderLabel = use('currentFolderLabel', () => '');
    export const pickFile = use('pickFile', async () => null);`),
  // For check-backup-folder.ts, which runs the real backupIO files against an in-memory folder.
  'expo-document-picker': stub(`export async function getDocumentAsync() { return { canceled: true, assets: null }; }`),
  'expo-sharing': stub(`export async function isAvailableAsync() { return false; } export async function shareAsync() {}`),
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
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    return { format: 'module', source: out.outputText, shortCircuit: true };
  }
  return next(url, ctx);
}
