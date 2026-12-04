<img src="assets/icon.png" alt="Blau Notes icon: a blue tit sitting on a note card" width="96" height="96" align="right">

# Blau Notes

A minimal, block-based notes app (Notion-style) for mobile and desktop, built with Expo / React Native.
Named after the *Blaumeise* (blue tit): small and colourful. Only the features you need – and a little playful.
Offline-first today, designed for sync and a native desktop app later.

## Dev setup

Tools are pinned in [`mise.toml`](mise.toml) (Node 24, Rust stable) so macOS, Linux and
Windows get the same environment. Install [mise](https://mise.jdx.dev), then:

```bash
mise trust && mise install   # Node + Rust at the pinned versions
mise run install             # npm ci
mise run web                 # Expo dev server for web on :8081
mise run check               # lint + typecheck (also: lint, typecheck, doctor)
mise tasks                   # list all tasks
```

The `npm run <script>` commands still work inside the mise environment. Native mobile builds:
`npm run ios` (needs Xcode + CocoaPods) and `npm run android` (needs Android Studio).

### Tests

The logic checks run in Node: `npm run test:model`, `test:undo`, `test:keys`, `test:links`, `test:markdown`,
`test:paste`, `test:tables`, `test:backup`. Browser end-to-end tests ([Playwright](https://playwright.dev),
Chromium, specs in `e2e/`) drive the web build:

```bash
npx playwright install chromium   # once (CI: --with-deps)
npm run test:e2e                  # starts its own Expo web server on :8090 (or reuses one already there)
npx playwright test --ui          # watch and debug
```

Each test starts with empty storage (a fresh browser context), so the app seeds its welcome page. The tests read
the store through `__notesDev` (development builds only) to tell one block with a line break from two blocks. CI
runs them on every push and pull request to main (`.github/workflows/e2e.yml`).

### Desktop app (macOS, Windows, Linux)

The desktop app is the web build in a native [Tauri](https://tauri.app) window (~11 MB). Its menu (New Page,
Send Feedback…, Settings…, Undo/Redo, Keyboard Shortcuts, Check for Updates…) lives in the macOS menu bar and in a
menu bar inside the window on Linux. Windows shows no menu bar: the app handles the same keys itself and Settings →
About has **Check for updates** (`NATIVE_MENU` in `src-tauri/src/lib.rs`, `hasNativeMenu` in `src/lib/desktop.ts`).
mise provides Node and Rust; Tauri also needs system pieces mise can't install
(see [Tauri prerequisites](https://tauri.app/start/prerequisites/)):

- **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- **Linux (Debian/Ubuntu):** `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`.
- **Windows:** Microsoft C++ Build Tools ("Desktop development with C++") and WebView2 (preinstalled on Windows 10/11).

```bash
mise run web            # terminal 1: dev server on :8081
mise run desktop        # terminal 2: desktop window with live reload
mise run desktop:build  # release build → src-tauri/target/release/bundle/
```

#### Releasing a version

Releases happen by themselves: every night (03:17 UTC) GitHub Actions checks whether `main` has new
commits since the last version tag. If not, nothing happens. If so, it tags the next patch version
(`v0.1.3` → `v0.1.4`), builds installers for macOS (universal), Windows and Linux, signs them for the
updater and publishes the release – at most one per day (free runners: the repo is public). The release
stays a draft until all three builds succeed.

- Bigger step: push a tag yourself, e.g. `git tag v0.2.0 && git push origin v0.2.0` – it's built and
  published the same way, and the nightly versions continue from it (`v0.2.1`, …).
- Right now: Actions → **Desktop release** → **Run workflow**.
- The version comes from the tag; `package.json` / `app.json` are set from it during the build, so the
  `version` in the repo is only the starting point.

#### Updates

The desktop app updates itself from GitHub Releases (Tauri updater): it checks shortly after start, every
6 hours and from the menu (**Check for Updates…**) or Settings → About (**Check for updates**), and shows a card – "Restart to update" saves the notes,
downloads, verifies the signature, installs and restarts. Only *published* releases count
(`releases/latest/download/latest.json`), so a draft is never offered.

Updates are signed with a key of your own (separate from Apple/Windows code signing; the builds aren't
code-signed yet, so macOS asks once on first launch – right-click → Open):

- The public key is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`.
- The private key and its password are the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep a backup of the key file: without it, installed apps can't be
  updated any more (they'd need a manual reinstall with a new key).
- Updater bundles are only made in CI (`src-tauri/tauri.updater.conf.json`), so `mise run desktop:build`
  needs no key.

The app used to be called Simple Notes (and Notes). Identifiers that existing installs and data depend on keep the old
names on purpose: the Tauri `identifier` (`com.maxaussprung.simplenotes` – it decides where the desktop app stores
notes), the Windows MSI `upgradeCode` (pinned to the value derived from the old product name so installers upgrade in
place), the iOS/Android ids, Expo `slug`/`scheme`, IndexedDB names, the backup magic `app: "simple-notes"` (imports
accept both names) and the blocks clipboard MIME type.

## Concepts

- **Space** – a workspace. Each space *is* a root page (the space's name is the root page's title).
- **Page** – a list of blocks. A **sub-page is a block** inside its parent page; nothing exists loose.
- **Blocks** – text, H1–H3, bulleted/numbered lists, checkbox, **to-do**, quote, code, divider,
  image (drag the right edge to resize), table, sub-page. Blocks can be indented (Tab / Shift+Tab, or the mobile toolbar).
- **Table** – `/table` inserts 3×3 with a header row. Cells hold inline Markdown (Shift+Enter for a line break).
  Tab / Shift+Tab move between cells (Tab in the last cell adds a row), Enter goes to the cell below (from the last
  row: to the block below), arrows at the text edge cross cells. Desktop: hover for ＋ row / column and a toolbar
  (header row, delete row / column); phone: long-press a cell or the three dots in the toolbar. Wide tables scroll sideways.
  Pasted Markdown / HTML tables (Jira, Confluence, Claude, Google Docs) become table blocks; copying a table block
  gives a Markdown table, an HTML table, and the exact cells for pasting back into the app.
- **To-do** (round, in the space's colour) – unlike a plain **checkbox**, which stays on its page, a to-do also
  appears in the global **To-dos** view (sidebar), grouped by space and page. Completed ones are hidden by default
  (toggle "Show completed"). A to-do can have a **due date** (block menu → Due date…, the calendar button a to-do shows
  while it is edited, or the date / calendar button in To-dos): shown after its text as "Today", "Tomorrow",
  "Mon 8 Dec" or "3 Dec" – in the space's colour when due today, red when overdue, grey otherwise. Stored as a plain `YYYY-MM-DD` date (`due` cell, no time zone). To-dos lists open
  ones by due date (overdue, today, later, then undated) and pages with the most urgent to-do first. Copying a to-do
  gives `- [ ] text (due 2026-12-08)`.
- **Formatting** – block text and table cells store inline Markdown: `**bold**`, `*italic*`, `~~strike~~`,
  `` `code` ``, links and **highlight** `==text==` (soft yellow; `<mark>` in copied HTML, and pasted `<mark>` / Google
  Docs highlight colours become `==…==`). Selecting text shows a small toolbar above it on web/desktop (Bold, Italic,
  Strikethrough, Code, Highlight, Link…) – after the mouse is released, never mid-drag; Esc closes it. On a phone the
  same buttons appear in the keyboard toolbar while text is selected. Keys: ⌘/Ctrl+B · I · E · Shift+X · Shift+H. A
  button or key turns the format off when the selection already has it (also for part of a formatted run, which is
  split); each change is one undo step. Pure logic in `src/lib/inlineFormat.ts` (`npm run test:markdown`).
- **Links** – ⌘/Ctrl+K (phone: the link button in the toolbar, or block menu → Link…) links the selected text, or inserts a link:
  paste a URL or search pages in the dropdown under the block (the `[[` / `@` picker with a field on top; Esc puts
  the selection back). Pasting a URL over selected text links it; bare `https://…` / `www.…` addresses show
  as links without changing the text. **Page links** – type `[[` or `@` to pick any page in any space (arrows / Enter /
  Esc, or tap). "New page …" from `[[` creates a sub-page here and links it; from `@` it only creates the page (on a
  line of its own the block becomes the page, in a sentence the name stays as text and the page goes below). Stored as `[Title](page:<pageId>)` (kept in
  copy, export and backups); a link never owns its page – only a sub-page block does. It shows the page's current
  title with a small page icon, struck through when the page is in the Trash, "Deleted page" once it's gone. The bottom of a page
  lists the live pages **linked from** it (backlinks). Parsing lives in `src/lib/links.ts` (`npm run test:links`).
- **Backups** – Settings → Backups: export/import (merge or replace) and an automatic daily backup into a folder
  (iOS: Files app → Blau Notes → Backups, on by default; desktop/Chromium: switch it on, then choose a folder). Keeps
  the last 30. "Backup due" (Settings row in the sidebar) only shows while daily backups are switched on. A backup is a
  `.zip` holding one `blau-notes-backup.json` (the same JSON format as before); older plain `.json` backups still import.
- **Trash** – deleting a block, sub-page or space moves it to the Trash; restoring brings it back in place with
  everything inside.
- **Feedback** – a form for [GitHub Issues](https://github.com/maxaussprung/blau-notes/issues) (Feedback in the
  sidebar, its ＋, ⌘/Ctrl+Shift+I, or Send Feedback… in the desktop menu on macOS / Linux). Pick bug, feature, accessibility or
  question; it opens the matching issue form (`.github/ISSUE_TEMPLATE/`) prefilled in the browser. Nothing is stored in
  the app. "Include app info" (on for bugs) attaches a technical snapshot – version, platform, window, theme,
  screen type, data counts, sync on/off and the last few errors, plus the open page's block structure without text;
  "Include this page's content" (always opt-in) attaches the page as Markdown. The form previews exactly what is sent
  (`src/lib/appInfo.ts`).

### Editor shortcuts

The full, searchable list opens as a dialog over the current page: **Keyboard shortcuts** in the sidebar,
**Settings → Keyboard shortcuts & Markdown**, ⌘/Ctrl+/ from anywhere (again to close), Help → Keyboard Shortcuts in the
desktop app's menu (macOS, Linux), or a `/shortcuts` link (`src/ui/ShortcutsModal.tsx`). Its data lives in `src/lib/shortcuts.ts`, most
used first; "Block types" shows each block's Markdown and its /command side by side. Update it whenever a key handler or
Markdown shortcut changes. Highlights:

| Type | Result |
| --- | --- |
| `/` | block menu (filter by typing, Enter to pick) |
| `# ` `## ` `### ` | headings |
| `- ` / `* ` | bulleted list |
| `1. ` | numbered list |
| `[] ` | checkbox |
| `() ` | to-do (also `/todo`) |
| `> ` | quote |
| ```` ``` ```` | code block (⌘/Ctrl+Enter to leave) |
| `---` | divider |
| `**bold**` `*italic*` `` `code` `` `~~strike~~` `==highlight==` `[link](url)` | inline formatting (or select text: toolbar, ⌘/Ctrl+B · I · E · Shift+X · Shift+H) |
| ⌘/Ctrl+K · `[[` · `@` | link the selection to a URL or page · link to a page |
| Tab / Shift+Tab | indent / outdent |
| Shift+Enter | line break inside a block |
| Paste Markdown or rich text | headings, lists (nested), checkboxes, quotes, code, dividers, images and links become blocks – from Markdown (Claude's copy button, `.md`) or HTML (Jira, Confluence, Google Docs, a selection in Claude chat or a web page; whichever kept more structure). Tables become table blocks (`tableToBlocks` in `src/lib/pasteMarkdown.ts`) |
| Shift / Cmd-click the drag handle | select a range / toggle blocks → Move to… (or a new page) · Delete (phone: block menu → Select) |
| Drag from the empty area around the text | select the blocks the rectangle crosses (Shift adds) – desktop/web |
| ⌘/Ctrl+C · X · V with blocks selected | copy / cut (to the Trash) / paste blocks after the selection or the focused block, in any page. The clipboard gets Markdown + HTML for other apps and the exact blocks for this one; a sub-page is pasted as a link to it, or moved when it was cut |

## Architecture

- `app/` – Expo Router screens: `page/[id]`, `todos`, `trash`, `feedback`, `settings`, `shortcuts` (only opens the shortcuts dialog over the home page); `_layout.tsx` is the shell (sidebar on wide
  screens, drawer on phones).
- `src/data/store.ts` – one TinyBase **MergeableStore** (CRDT) + indexes. Tables: `spaces`, `pages`, `blocks`,
  `tableRows` / `tableCols` / `tableCells` (table blocks' content, merged per cell – `src/data/tables.ts`) (plus legacy
  `feedback` rows from older versions, listed on the Feedback screen until sent to GitHub or removed).
- `src/data/persist.ts` / `persist.web.ts` – SQLite on native, IndexedDB on web.
- `src/data/model.ts` – all data operations (create, move, trash, restore, …). `repairTree()` restores the tree
  invariants after merges (sync, backup import): orphaned sub-pages get a new owner block, nothing is dropped.
- `src/data/order.ts` – fractional `order`s (midpoint inserts, renumbered when the gap runs out, ties by id).
- `npm run test:model` – data-model assertions + seeded fuzz run (`scripts/test-model.ts`).
- `src/editor/` – the block editor. Each block renders as formatted text and becomes a `TextInput` when focused.
  `undo.ts` keeps one undo history of this device's edits (told apart by their HLC stamps; synced and loaded
  changes are never undone) – `npm run test:undo`.

- `server/` – self-hosted sync server (Node, TinyBase WsServer + SQLite). One isolated store per
  user, access keys, serves the web build. Deploy with Docker + Caddy: see **DEPLOY.md**.
- `src/data/sync.ts` – client side of sync; settings live in a device-local store (`src/data/local.ts`).

### Known limits

- **Phone, the instant after Return or a tap on another block** (the keyboard is still moving to the new block,
  well under a tenth of a second): keys typed then are passed on to the new block (`forwardIfStale` in
  `src/editor/BlockRow.tsx`), with two gaps. A Backspace in that instant is ignored – press it again. And if a
  key reaches the new block directly while passed-on keys are still on their way, the passed-on keys can be
  dropped. Both were found by reading the code, not seen in tests. Web and desktop are not affected.

### Roadmap hooks

- **End-to-end encryption** of note contents before they reach the server.
- **Desktop**: code signing / notarization and auto-updates (`tauri-plugin-updater`).
- **Images on web** are stored as downscaled data URLs; move to blob storage when sync arrives.

## License

Copyright (c) 2026 Maximilian Aussprung

Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later).
You may use, modify and share this software – also commercially – but if you distribute a
modified version **or run it as a network service** (e.g. a hosted notes or sync server), you must
make your complete source code available under the same license.

The app's icons are [Lucide](https://lucide.dev) icons (ISC license, see
[src/ui/LICENSE-lucide.txt](src/ui/LICENSE-lucide.txt)), drawn as SVG through `src/ui/icons.tsx`.
