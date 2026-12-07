// Mutation testing (stryker.config.mjs): npm run test:sync.
import { run } from './tap-wrap.mjs';

await run('scripts/check-sync.ts');
