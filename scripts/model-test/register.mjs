// Node loader for scripts/test-model.ts (also test-undo.ts, check-keys.ts): `node --import ./scripts/model-test/register.mjs scripts/test-model.ts`.
// Transpiles the app's TypeScript with the repo's `typescript`, resolves `@/…` to src/, and stubs the few
// native/UI modules the data layer imports (react-native, tinybase/ui-react, @/lib/backupIO).
import { register } from 'node:module';

register('./hooks.mjs', import.meta.url);
