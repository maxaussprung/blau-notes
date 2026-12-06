# Development

## Dev setup

Tools are pinned in [`mise.toml`](../mise.toml) (Node 24, Rust stable) so macOS, Linux and Windows get the same
environment. Install [mise](https://mise.jdx.dev), then:

```bash
mise trust && mise install   # Node + Rust at the pinned versions
mise run install             # npm ci
mise run web                 # Expo dev server for web on :8081
mise run check               # lint + typecheck (also: lint, typecheck, doctor)
mise tasks                   # list all tasks
```

The `npm run <script>` commands still work inside the mise environment. Native mobile builds: `npm run ios` (needs
Xcode + CocoaPods) and `npm run android` (needs Android Studio).

The desktop app (Tauri) needs a few more system pieces: see [desktop.md](desktop.md#prerequisites).

## Tests

The logic checks run in Node: `npm run test:model`, `test:undo`, `test:keys`, `test:links`, `test:markdown`,
`test:linkcolors`, `test:paste`, `test:tables`, `test:backup`, `test:code`. `npm run test:server` starts the sync
server (`server/`, needs `cd server && npm ci` once) on a free port with a temporary data folder and checks that
bad requests are refused without taking it down.

Browser end-to-end tests ([Playwright](https://playwright.dev), Chromium, specs in `e2e/`) drive the web build:

```bash
npx playwright install chromium   # once (CI: --with-deps)
npm run test:e2e                  # starts its own Expo web server on :8090 (or reuses one already there)
E2E_PORT=8091 npm run test:e2e    # another port when 8090 is taken
npx playwright test --ui          # watch and debug
```

Each test starts with empty storage (a fresh browser context), so the app seeds its welcome page. The tests read
the store through `__notesDev` (development builds only) to tell one block with a line break from two blocks. CI
runs them on every push and pull request to main (`.github/workflows/e2e.yml`).
