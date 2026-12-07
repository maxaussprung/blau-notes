// Node loader for every unit check under scripts/ (test-model.ts, test-undo.ts, check-*.ts): `node --import ./scripts/model-test/register.mjs scripts/test-model.ts`.
// Transpiles the app's TypeScript with the repo's `typescript`, resolves `@/…` to src/, and stubs the few
// native/UI modules the app code imports (react-native, expo modules, Tauri-facing persisters and sockets – see
// STUBS in hooks.mjs; several hand over to fakes a check puts in globalThis).
import { register } from 'node:module';

register('./hooks.mjs', import.meta.url);
