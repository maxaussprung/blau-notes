// Mutation testing (stryker.config.mjs): npm run test:images.
import { run } from './tap-wrap.mjs';

await run('scripts/check-images.ts');
