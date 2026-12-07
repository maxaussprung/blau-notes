// Mutation testing (stryker.config.mjs): npm run test:firstrun.
import { run } from './tap-wrap.mjs';

await run('scripts/check-first-run.ts');
