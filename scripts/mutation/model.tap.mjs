// Mutation testing (stryker.config.mjs): npm run test:model with a shorter fuzz run than the default (3000 steps ×
// seeds 1–5), so one run per mutant stays at a few seconds. MUTATION_FUZZ_STEPS / MUTATION_FUZZ_SEEDS override it.
import { run } from './tap-wrap.mjs';

await run('scripts/test-model.ts', [process.env.MUTATION_FUZZ_STEPS ?? '500', process.env.MUTATION_FUZZ_SEEDS ?? '1,2']);
