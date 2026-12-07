// Loaded after a release's own scripts/model-test/register.mjs (see generate.mjs), so these hooks run first: the
// backup file that release's exportBackup() hands to the platform is kept in globalThis.__olddataExports instead of
// being dropped by the plain test stub.
import { register } from 'node:module';

const stub = `
  const exports_ = (globalThis.__olddataExports ??= []);
  export async function collectImages() { return {}; } // web: images are data URLs inside the notes
  export async function prepareImport(b) { return b.tables; }
  export async function saveSafetyBackup() { return { ok: true, location: 'memory' }; }
  export async function exportFile(data, name) { exports_.push({ data, name }); return { ok: true, location: 'memory' }; }
  export async function writeToBackupFolder() { return { ok: true, location: 'memory' }; }
  export const folderKind = 'fixed';
  export async function backupFolderReady() { return true; }
  export async function chooseFolder() { return null; }
  export async function requestFolderPermission() { return true; }
  export function currentFolderLabel() { return ''; }
  export async function pickFile() { return null; }
`;

register(
  'data:text/javascript,' +
    encodeURIComponent(`
      export async function resolve(spec, ctx, next) {
        if (spec === '@/lib/backupIO') return { url: 'data:text/javascript,' + ${JSON.stringify(encodeURIComponent(stub))}, shortCircuit: true };
        return next(spec, ctx);
      }`),
);
