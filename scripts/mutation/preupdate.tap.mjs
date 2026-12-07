// Mutation testing (stryker.config.mjs): npm run test:preupdate.
import { run } from './tap-wrap.mjs';

await run('scripts/check-pre-update.ts');
