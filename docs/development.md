# Development

## Dev setup

Tools are pinned in [`mise.toml`](../mise.toml) (Node 24, Rust stable) so macOS, Linux and Windows get the same
environment. Install [mise](https://mise.jdx.dev), then:

```bash
mise trust && mise install   # Node + Rust at the pinned versions
mise run install             # npm ci
mise run web                 # Expo dev server for web on :8081
mise run check               # lint + typecheck + unused code (also: lint, typecheck, knip, coverage, doctor)
mise tasks                   # list all tasks
```

The `npm run <script>` commands still work inside the mise environment. Native mobile builds: `npm run ios` (needs
Xcode + CocoaPods) and `npm run android` (needs Android Studio).

The desktop app (Tauri) needs a few more system pieces: see [desktop.md](desktop.md#prerequisites).

## Checks

Code quality is measured, and CI fails when it slips (`.github/workflows/e2e.yml`, job `checks`, on every push and
pull request to main; the nightly release gate in `desktop.yml` runs the same):

- **Lint** – `npm run lint` (`expo lint --max-warnings 0`): a warning fails like an error. If a hook really must
  leave a dependency out, disable `react-hooks/exhaustive-deps` for that one line with a short reason.
- **Typecheck** – `npm run typecheck`.
- **Unused code** – `npm run knip` ([knip](https://knip.dev), config in `knip.jsonc`): unused files, exports and
  dependencies. Remove what it finds, or un-export what is only used in its own file; ignore something in
  `knip.jsonc` only when it is used in a way knip can't see, with a comment why.
- **Coverage floor** – `npm run coverage` runs the unit checks (`npm run test:unit`: every `test:*` above except the
  slow `test:model` fuzz run and `test:server`) under [c8](https://github.com/bcoe/c8) and prints line coverage of
  the logic code (`src/data/`, `src/lib/`), counting files no check loads as 0 %. Screens and the editor
  (`src/ui/`, `src/editor/`, `app/`) are covered by the browser tests instead. It fails below the floor: `"lines"`
  in `.c8rc.json` (60 % on 2026-12-07). Raise the floor when tests are added; lower it only on purpose. `npx c8 report --reporter text`
  afterwards shows it per file.

`mise run check` = lint + typecheck + knip (a few seconds); `mise run coverage` takes about 20 s.

## Tests

The logic checks run in Node: `npm run test:model`, `test:undo`, `test:keys`, `test:links`, `test:markdown`,
`test:linkcolors`, `test:paste`, `test:tables`, `test:backup`, `test:code`, `test:firstrun`, `test:primary`
(`npm run test:unit` runs all of them but `test:model`). `npm run test:server` starts the sync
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
