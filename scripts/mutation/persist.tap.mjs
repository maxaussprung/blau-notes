// Mutation testing (stryker.config.mjs): npm run test:persist.
import { run } from './tap-wrap.mjs';

await run('scripts/check-persist.ts');
