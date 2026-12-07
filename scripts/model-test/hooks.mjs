import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ts = createRequire(ROOT + 'package.json')('typescript');

const stub = (src) => 'data:text/javascript,' + encodeURIComponent(src);
const STUBS = {
  'react-native': stub(`export const Platform = { OS: 'web', select: (o) => ('web' in o ? o.web : o.default) }; export const useColorScheme = () => 'light'; export const Linking = { openURL: async () => {} };`),
  'tinybase/ui-react': stub(`export const useCell = () => undefined;`),
  '@/lib/backupIO': stub(`
    export async function collectImages() { return {}; }
    export async function prepareImport(b) { return b.tables; }
    export async function saveSafetyBackup() { return { ok: true, location: 'memory' }; }
    export async function exportFile() { return { ok: true, location: 'memory' }; }
    export async function writeToBackupFolder() { return { ok: true, location: 'memory' }; }
    export const folderKind = 'fixed';
    export async function backupFolderReady() { return true; }
    export async function chooseFolder() { return null; }
    export async function requestFolderPermission() { return true; }
    export function currentFolderLabel() { return ''; }
    export async function pickFile() { return null; }`),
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
