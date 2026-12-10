// Mutation testing (stryker.config.mjs): npm run test:notebooks.
import { run } from './tap-wrap.mjs';

await run('scripts/check-notebooks.ts');
