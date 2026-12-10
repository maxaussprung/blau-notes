// Mutation testing (stryker.config.mjs): npm run test:e2ee.
import { run } from './tap-wrap.mjs';

await run('scripts/check-sync-e2ee.ts');
