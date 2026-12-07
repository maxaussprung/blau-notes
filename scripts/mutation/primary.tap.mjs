// Mutation testing (stryker.config.mjs): npm run test:primary.
import { run } from './tap-wrap.mjs';

await run('scripts/check-primary.ts');
