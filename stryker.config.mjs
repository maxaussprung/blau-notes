// Mutation testing of the data module (src/data): `npm run mutation` / `mise run mutation`.
// StrykerJS changes the code in small ways ("mutants": a flipped condition, a removed line, …) and runs the unit
// checks against each one; a mutant the checks don't notice "survived". See docs/architecture.md → "Mutation testing".
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  mutate: [
    'src/data/**/*.ts',
    // Transport and storage glue, not reachable from the unit checks: sync.ts is the WebSocket client (its repair
    // and first-sync logic lives in model.ts / firstRun.ts, which are mutated), persist*.ts are the SQLite /
    // IndexedDB persisters (covered by the browser e2e tests), local.ts is the device-local store and sync status.
    '!src/data/sync.ts',
    '!src/data/persist.ts',
    '!src/data/persist.web.ts',
    '!src/data/local.ts',
    // Old in-app feedback rows shown for sending to GitHub – not notes.
    '!src/data/legacyFeedback.ts',
  ],
  testRunner: 'tap',
  plugins: ['@stryker-mutator/tap-runner'],
  tap: {
    // One file per unit check that touches src/data (scripts/mutation/tap-wrap.mjs turns its ✓/✗ lines into TAP).
    testFiles: ['scripts/mutation/*.tap.mjs'],
    nodeArgs: ['--no-warnings', '--import', './scripts/model-test/register.mjs', '-r', '{{hookFile}}', '{{testFile}}'],
  },
  // Each mutant runs only the checks that reach its code.
  coverageAnalysis: 'perTest',
  // Only what the checks need goes into Stryker's sandbox copy (node_modules is linked).
  ignorePatterns: ['/*', '!/src', '!/scripts', '!/package.json', '!/tsconfig.json', '!/stryker.config.mjs'],
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/index.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  incrementalFile: 'reports/mutation/stryker-incremental.json',
  // The run fails below 80 % (the owner's floor for the data code).
  thresholds: { high: 90, low: 80, break: 80 },
  disableTypeChecks: 'src/data/**/*.ts',
  timeoutMS: 10000,
  tempDirName: '.stryker-tmp',
  cleanTempDir: 'always',
};
