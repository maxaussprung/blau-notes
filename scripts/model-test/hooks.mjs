import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ts = createRequire(ROOT + 'package.json')('typescript');

const stub = (src) => 'data:text/javascript,' + encodeURIComponent(src);
const STUBS = {
  'react-native': stub(`export const Platform = { OS: 'web', select: (o) => ('web' in o ? o.web : o.default) }; export const useColorScheme = () => 'light'; export const Linking = { openURL: async () => {} };`),
  'tinybase/ui-react': stub(`export const useCell = () => undefined;`),
  // A check can put a real backupIO module (e.g. backupIO.web.ts on a fake IndexedDB) in globalThis.__backupIO
  // before importing src/data/backup.ts; otherwise these in-memory defaults are used.
  '@/lib/backupIO': stub(`
    const real = globalThis.__backupIO;
    const d = {
      async collectImages() { return {}; },
      async prepareImport(b) { return b.tables; },
      async saveSafetyBackup() { return { ok: true, location: 'memory' }; },
      async exportFile() { return { ok: true, location: 'memory' }; },
      async writeToBackupFolder() { return { ok: true, location: 'memory' }; },
      folderKind: 'fixed',
      async backupFolderReady() { return true; },
      async chooseFolder() { return null; },
      async requestFolderPermission() { return true; },
      currentFolderLabel() { return ''; },
      async pickFile() { return null; },
      async keepPreUpdateCopy() { return { ok: false, reason: 'not here' }; },
      async readPreUpdateCopy() { return null; },
    };
    const m = real ?? d;
    export const collectImages = m.collectImages, prepareImport = m.prepareImport, saveSafetyBackup = m.saveSafetyBackup,
      exportFile = m.exportFile, writeToBackupFolder = m.writeToBackupFolder, folderKind = m.folderKind,
      backupFolderReady = m.backupFolderReady, chooseFolder = m.chooseFolder, requestFolderPermission = m.requestFolderPermission,
      currentFolderLabel = m.currentFolderLabel, pickFile = m.pickFile, keepPreUpdateCopy = m.keepPreUpdateCopy,
      readPreUpdateCopy = m.readPreUpdateCopy;`),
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
      // Inline source maps: coverage (npm run coverage) maps back to the .ts lines.
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, inlineSourceMap: true },
    });
    return { format: 'module', source: out.outputText, shortCircuit: true };
  }
  return next(url, ctx);
}
