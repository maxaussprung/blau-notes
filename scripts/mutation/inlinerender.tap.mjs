// Mutation testing (stryker.config.mjs): npm run test:inlinerender.
import { run } from './tap-wrap.mjs';

await run('scripts/check-inline-render.ts');
