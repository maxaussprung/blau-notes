// Mutation testing (stryker.config.mjs): npm run test:feedback.
import { run } from './tap-wrap.mjs';

await run('scripts/check-feedback.ts');
