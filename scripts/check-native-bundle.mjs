// The phone build drops web-only code as dead code. If that removes a variable's declaration but keeps an
// assignment to it, the app crashes at start ("Property 'x' doesn't exist") – only in a release build.
// This exports the iOS bundle and lets the Hermes compiler list every name that isn't declared anywhere;
// anything that isn't a known global of the phone's JavaScript engine fails the check.
//
//   npm run test:native-bundle
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const KNOWN = new Set(
  `setTimeout setInterval clearTimeout clearInterval setImmediate clearImmediate requestAnimationFrame
  cancelAnimationFrame requestIdleCallback cancelIdleCallback queueMicrotask performance postMessage onmessage fetch
  btoa atob alert XMLHttpRequest WritableStream ReadableStream TransformStream Worker WebSocket WeakRef URLSearchParams
  URL TextDecoder TextEncoder Response Request Headers FormData FileReader Blob AbortSignal AbortController Promise Node
  Image ResizeObserver ErrorUtils REACT_NAVIGATION_DEVTOOLS`.split(/\s+/),
);

const out = mkdtempSync(join(tmpdir(), 'notit-ios-bundle-'));
try {
  execFileSync('npx', ['expo', 'export', '--platform', 'ios', '--output-dir', out, '--no-bytecode', '--no-minify'], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const dir = join(out, '_expo/static/js/ios');
  const bundle = join(dir, readdirSync(dir).find((f) => f.endsWith('.js')));
  const hermesc = join('node_modules/hermes-compiler/hermesc', process.platform === 'darwin' ? 'osx-bin' : process.platform === 'win32' ? 'win64-bin' : 'linux64-bin', 'hermesc');
  // Warnings go to stderr; the compile itself succeeds.
  const run = spawnSync(hermesc, ['-Wundefined-variable', '-emit-binary', '-out', join(out, 'b.hbc'), bundle], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const log = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const names = [...log.matchAll(/the variable "([^"]+)" was not declared/g)].map((m) => m[1]);
  const unknown = [...new Set(names)].filter((n) => !KNOWN.has(n));
  if (unknown.length) {
    console.log(`✗ the phone bundle uses names that are declared nowhere (a crash in the phone app): ${unknown.join(', ')}`);
    process.exit(1);
  }
  console.log(`✓ the phone bundle declares every name it uses (${new Set(names).size} known globals)`);
} finally {
  rmSync(out, { recursive: true, force: true });
}
