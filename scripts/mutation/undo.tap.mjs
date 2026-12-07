// Mutation testing (stryker.config.mjs): npm run test:undo.
import { run } from './tap-wrap.mjs';

await run('scripts/test-undo.ts');
