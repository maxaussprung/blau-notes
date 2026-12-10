// Stryker's tap runner, with the checks run in a fixed order: the fast, specific ones first and the slow fuzz run
// (test:model) last. A mutant stops at the first check that fails, so most of them never reach the slow one.
// (The plain tap runner takes the files in directory order.) Used by stryker.config.mjs as testRunner 'tap-ordered'.
import { createTapTestRunnerFactory } from '@stryker-mutator/tap-runner';

const createTapTestRunner = createTapTestRunnerFactory();

const ORDER = ['data', 'primary', 'firstrun', 'preupdate', 'feedback', 'backup-folder', 'sync', 'e2ee', 'images', 'notebooks', 'undo', 'inlinerender', 'persist', 'olddata', 'model'];
const rank = (file) => {
  const i = ORDER.findIndex((name) => file.endsWith(`/${name}.tap.mjs`));
  return i < 0 ? ORDER.length : i;
};
const ordered = (files) => [...files].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));

function createOrderedTapTestRunner(injector) {
  const runner = createTapTestRunner(injector);
  const init = runner.init.bind(runner);
  runner.init = async () => {
    await init();
    runner.testFiles = ordered(runner.testFiles);
  };
  const mutantRun = runner.mutantRun.bind(runner);
  runner.mutantRun = (options) => mutantRun({ ...options, testFilter: options.testFilter && ordered(options.testFilter) });
  return runner;
}
createOrderedTapTestRunner.inject = createTapTestRunner.inject;

export const strykerPlugins = [{ kind: 'TestRunner', name: 'tap-ordered', factory: createOrderedTapTestRunner }];
