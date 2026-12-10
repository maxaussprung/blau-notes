// Mutation testing (stryker.config.mjs): npm run test:profiles.
import { run } from './tap-wrap.mjs';

await run('scripts/check-profiles.ts');
