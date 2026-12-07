// Mutation testing (stryker.config.mjs): npm run test:olddata.
import { run } from './tap-wrap.mjs';

await run('scripts/check-olddata.ts');
