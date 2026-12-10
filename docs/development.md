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
  (`src/ui/`, `src/editor/`, `app/`) are covered by the browser tests instead. It fails below 80 % (`"lines"`
  in `.c8rc.json`). `npx c8 report --reporter text` afterwards shows it per file. All checks load the app code through
  the same loader (`scripts/model-test/register.mjs`), so their coverage merges per file. Platform modules that
  can't run in Node are replaced there by fakes a check puts in `globalThis` (socket, IndexedDB persister, Tauri,
  file system, Text / View), so the logic around them is still measured. Left out of the measurement:
  - `src/data/persist.ts` – native only: opens the expo-sqlite database and starts TinyBase's own auto-save; no
    logic of its own (the web saver with its logic, `persist.web.ts`, is checked by `test:persist`).

`mise run check` = lint + typecheck + knip (a few seconds); `mise run coverage` takes about 20 s.

## Tests

The logic checks run in Node: `npm run test:model`, `test:undo`, `test:keys`, `test:links`, `test:markdown`,
`test:linkcolors`, `test:paste`, `test:tables`, `test:backup`, `test:code`, `test:firstrun`, `test:primary`,
`test:preupdate`, `test:feedback` (issue links, app info never leaking note text), `test:sync` (server address,
each profile's sync settings, Create sync key, I have a sync key and the replace question, status), `test:e2ee` (sync key, encryption, devices converging through the real server), `test:persist` (web saving), `test:desktop` (links, desktop menu,
updater), `test:inlinerender` (how block text and links are drawn), `test:nativefiles` (phone images and backup
files), `test:images` (image files: original bytes, backups, sync), `test:profiles` (the list of profiles, each
profile's storage, backups per profile, Open / Add / Delete, desktop windows) (`npm run test:unit` runs all of them but `test:model`, whose assertions and a short fuzz run as
`test:modelquick`). `npm run test:server` starts the sync
server (`server/`, no packages needed) on free ports with temporary data folders and checks accounts, the rate
limit, the quota, segments and compaction, images, the long-poll and deleting.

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
