// Runs one of the unit checks (scripts/*.ts, which print "✓ name" / "✗ name") so StrykerJS's tap-runner can read
// it: every ✓ / ✗ line becomes a TAP "ok" / "not ok", everything else a TAP comment. Used by the *.tap.mjs files
// next to this one (see stryker.config.mjs and docs/architecture.md → "Mutation testing").
import { writeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

let n = 0;
let failed = 0;
// Synchronous writes: a check that ends with process.exit() must not lose its last lines.
const out = (line) => writeSync(1, line + '\n');

function tap(text) {
  const [first, ...rest] = String(text).split('\n');
  if (first.startsWith('✓ ')) out(`ok ${++n} - ${first.slice(2)}`);
  else if (first.startsWith('✗ ')) {
    failed++;
    out(`not ok ${++n} - ${first.slice(2)}`);
  } else if (first.trim()) out(`# ${first}`);
  for (const line of rest) if (line.trim()) out(`# ${line}`);
}

/** Runs `script` (relative to the repo root) with `args` as its command line. */
export async function run(script, args = []) {
  console.log = (...parts) => tap(parts.join(' '));
  console.warn = console.info = () => {};
  process.on('exit', (code) => {
    // A check that stopped without saying which assertion failed (a crash, process.exit(1)) is a failure too.
    if (code !== 0 && !failed) out(`not ok ${++n} - ${script} exited with code ${code}`);
    out(`1..${n}`);
  });
  process.argv = [process.argv[0], script, ...args];
  try {
    await import(pathToFileURL(script).href);
  } catch (e) {
    out(`not ok ${++n} - ${script} crashed: ${String(e?.message ?? e).split('\n')[0]}`);
    failed++;
    process.exitCode = 1;
  }
}
