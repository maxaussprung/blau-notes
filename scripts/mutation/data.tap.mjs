// Mutation testing (stryker.config.mjs): npm run test:data.
import { run } from './tap-wrap.mjs';

await run('scripts/check-data.ts');
