// Mutation testing of the data module (src/data): `npm run mutation` / `mise run mutation`.
// StrykerJS changes the code in small ways ("mutants": a flipped condition, a removed line, …) and runs the unit
// checks against each one; a mutant the checks don't notice "survived". See docs/architecture.md → "Mutation testing".
export default {
  mutate: [
    'src/data/**/*.ts',
    // The native SQLite persister: a few lines of expo-sqlite wiring the Node checks can't load (they stub it).
    '!src/data/persist.ts',
  ],
  // The tap runner, with the checks in a fixed order (fast ones first): scripts/mutation/ordered-tap-runner.mjs.
  testRunner: 'tap-ordered',
  plugins: ['@stryker-mutator/tap-runner', './scripts/mutation/ordered-tap-runner.mjs'],
  tap: {
    // One file per unit check that touches src/data (scripts/mutation/tap-wrap.mjs turns its ✓/✗ lines into TAP).
    testFiles: ['scripts/mutation/*.tap.mjs'],
    nodeArgs: ['--no-warnings', '--import', './scripts/model-test/register.mjs', '-r', '{{hookFile}}', '{{testFile}}'],
  },
  // Each mutant runs only the checks that reach its code.
  coverageAnalysis: 'perTest',
  // Only what the checks need goes into Stryker's sandbox copy (node_modules is linked).
  // .github: the issue forms test:feedback reads. server: the sync server test:sync and test:e2ee run against.
  ignorePatterns: ['/*', '!/src', '!/scripts', '!/package.json', '!/tsconfig.json', '!/stryker.config.mjs', '!/.github', '!/server'],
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
