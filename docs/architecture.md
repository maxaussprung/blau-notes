# Architecture

## App

- `app/` – Expo Router screens: `page/[id]`, `todos`, `trash`, `settings`; `feedback` and `shortcuts` only open
  their dialog (`src/ui/FeedbackModal.tsx`, `src/ui/ShortcutsModal.tsx`, both on `src/ui/Dialog.tsx`) over the home
  page; `_layout.tsx` is the shell (sidebar on wide screens, drawer on phones, at most one dialog over the page).
- `src/data/store.ts` – one TinyBase **MergeableStore** (CRDT) + indexes. Tables: `spaces`, `pages`, `blocks`,
  `tableRows` / `tableCols` / `tableCells` (table blocks' content, merged per cell – `src/data/tables.ts`) (plus
  legacy `feedback` rows from older versions, listed in the Feedback dialog until sent to GitHub or removed).
- `src/data/persist.ts` / `persist.web.ts` – SQLite on native, IndexedDB on web.
- `src/data/model.ts` – all data operations (create, move, trash, restore, …). `repairTree()` restores the tree
  invariants after merges (sync, backup import): orphaned sub-pages get a new owner block, nothing is dropped.
- Organising pages: `movePage()` in `model.ts` moves a page's owner `page` block into another page (before / after a
  sibling's block, or at the end) – a plain block move, one undo step. The sidebar tree's drag and drop lives in
  `src/ui/pageTreeDrag.tsx`, where a drop lands in `src/lib/treeDrop.ts` (pure, tested in `test:model`). The editor's block drag can drop into a
  sub-page block (`src/lib/blockDrop.ts`) or onto a sidebar page (`sidebarDropTarget()` in `pageTreeDrag.tsx`). The other
  way round, a page dragged out of the tree onto the open page (wide layout, mouse) asks the editor's
  `setPageLinkDropTarget()` registration where it is, and the drop calls `insertPageLinkBlock()` – a link, no move.
- Primary space (★, opens at start): the `spaces` row's optional `primaryAt` cell (a timestamp). `primarySpaceId()`
  in `model.ts` picks the live space with the highest `primaryAt` (ties: the larger id), else the first live space –
  exactly one by construction, also after a sync merge (the later star wins) and when the primary is trashed.
  `setPrimarySpace()` writes `max(now, highest primaryAt + 1)`, so a device with a slow clock still wins when the
  star is given there. No migration; seeding the welcome space never sets it; a backup merge keeps the later star
  (`npm run test:primary`).
- `src/data/order.ts` – fractional `order`s (midpoint inserts, renumbered when the gap runs out, ties by id).
- `npm run test:model` – data-model assertions + seeded fuzz run (`scripts/test-model.ts`).
- `src/editor/` – the block editor. Each block renders as formatted text and becomes a `TextInput` when focused.
  `undo.ts` keeps one undo history of this device's edits (told apart by their HLC stamps; synced and loaded changes
  are never undone) – `npm run test:undo`.
- Dropdowns under a block (`/` menu, page picker, ⌘K, Move to…, code language, table cell picker) are
  `FloatingMenu`s (`src/editor/Floating.tsx`): PageEditor draws them in one layer over the page content, under their
  anchor or above it without room below, capped to the visible page (above the keyboard on phones). Web and native alike.
- Code blocks: the block row's optional `lang` cell (`html`, `css`, `js`, `ts`, `xml`, `java`, `sql`; empty = plain text).
  `src/lib/codeLangs.ts` (ids, labels, aliases, fence parsing), `src/lib/codeHighlight.ts` (Prism core with only
  those grammars, tokens memoised, nothing over 20,000 characters), `src/editor/CodeBlock.tsx` (coloured text, the
  language label and dropdown). Unfocused code is coloured on every platform; while editing on web a coloured mirror
  sits under the field's transparent text (native edits plain) – `npm run test:code`.

## Sync

- `server/` – self-hosted sync server (Node, TinyBase WsServer + SQLite). One isolated store per user, access keys,
  serves the web build. Deploy with Docker + Caddy: see [deploy.md](deploy.md).
- `src/data/sync.ts` – client side of sync; settings live in a device-local store (`src/data/local.ts`). After
  each (re)connect it exchanges everything (load, then save); if that fails the status turns offline ("Can't reach
  … – retrying") and it reconnects, so it never stays on "Syncing…".
- First run (`src/data/firstRun.ts`, `npm run test:firstrun`): a new device seeds a welcome space and is `pristine`
  (device-local) until its first **local** edit – told apart from merged-in changes by the HLC stamp, like undo;
  tree repairs don't count. After the first successful sync, a still-pristine device whose account brought other
  spaces moves the welcome space to the Trash (not deleted for good). The flag is read at that moment, so editing
  the welcome space while sync is still connecting keeps it.

## Startup

- `startPersistence()` rejects when the saved notes can't be read or nothing can be written (TinyBase only reports
  load errors, so `persist.web.ts` collects them; a brand-new, empty database is not an error). The app then shows
  "Your notes couldn't be opened" with Try again – no welcome space, no sync, no editor, so nothing is saved over
  the notes.

- Unsaved-edits journal (web and desktop, `persist.web.ts`, `npm run test:persist`): a save to IndexedDB is
  asynchronous and edits made during it wait for the next one, which can't start once the page is going away
  (reload, tab closed, phone killing the page). So every edit made in this session is also written synchronously
  to localStorage (`notes-app-unsaved:<session>`) and dropped once a finished save includes it. The next start
  merges any journal left behind into the loaded notes (by each cell's stamp, so it never overrides anything newer),
  saves, and removes it. The native SQLite persister has no journal (phone app parked).

- Backup before an update (`startPreUpdateBackup()` in `src/data/backup.ts`, `npm run test:preupdate`): right after
  the notes load – before the welcome space, `repairTree()` and sync – the app compares its version
  (`expo-constants`, set from the release tag) with `lastVersion` in the device-local store. If they differ (or
  nothing is recorded but there are notes: installs from before this existed), it snapshots the tables at once and
  zips/writes them a second later, so the app shows without waiting. Folder ready → a file in the backup folder;
  otherwise `keepPreUpdateCopy()` puts the zip into IndexedDB (`notes-app-handles`, key `preUpdateCopy`, replacing
  the previous one; `preUpdateCopyAt` / `preUpdateCopyVersion` in the local store drive the Settings row).
  `lastVersion` is written only after that succeeded; a failure is logged and the next start tries again.

## Old data

- `npm run test:olddata` (`scripts/check-olddata.ts`) proves the current code opens notes saved by every released
  version complete and unchanged: for each `scripts/fixtures/versions/<tag>/` it opens the saved IndexedDB content
  the way the app starts (`persist.web.ts`, then the start-up repairs), imports that release's exported backup,
  round-trips a backup, and merges in the sync server's stored form – each time comparing every cell, the live
  blocks of every page in order, trash state and table cells with `expected.json` (written by the old release),
  plus the tree invariants.
- The fixtures are written by each release's own code: `npm run olddata:generate` (all tags without
  fixtures; or name tags, `--force` to rewrite). It `git archive`s the tag, runs `scripts/olddata/sample.ts` there
  with the tag's own test loader and a fixed clock and random source (same output every run). Details:
  `scripts/fixtures/versions/README.md`.
- A change that rewrites saved data on purpose (a migration) makes this check fail until it says which cells may
  change and how – write that into `check-olddata.ts` explicitly; never regenerate old fixtures to make it pass.

## Known limits

- **Phone, the instant after Return or a tap on another block** (the keyboard is still moving to the new block, well
  under a tenth of a second): keys typed then are passed on to the new block (`forwardIfStale` in
  `src/editor/BlockRow.tsx`), with two gaps. A Backspace in that instant is ignored – press it again. And if a key
  reaches the new block directly while passed-on keys are still on their way, the passed-on keys can be dropped.
  Both were found by reading the code, not seen in tests. Web and desktop are not affected.

## Mutation testing

`npm run mutation` (`mise run mutation`) measures whether the unit checks would catch a bug in the data code – one
that loses or corrupts notes. [StrykerJS](https://stryker-mutator.io) makes small changes to `src/data/` (a flipped
condition, a removed line, another constant: "mutants") and runs the checks against each; a mutant no check
notices "survived". The score is the share of mutants that were caught. The run fails below 80 %
(`thresholds.break` in `stryker.config.mjs`).

- Mutated: everything in `src/data/` except `persist.ts` (the native SQLite persister: expo-sqlite wiring the Node
  checks can't load).
- The checks it runs: `scripts/mutation/*.tap.mjs`, one per unit check that touches `src/data` (`test:model` with a
  shorter fuzz run). `scripts/mutation/tap-wrap.mjs` turns their ✓/✗ lines into TAP for Stryker's tap runner, which
  runs only the checks that reach a mutant's code – fast ones first, the fuzz run last
  (`scripts/mutation/ordered-tap-runner.mjs`), stopping at the first that fails. `scripts/check-data.ts`
  (`npm run test:data`) holds the behaviour checks written against survivors: where blocks and pages land, what Trash
  and Delete forever remove, what an import keeps, what a repair fixes. A new unit check that touches `src/data` gets
  a `.tap.mjs` file and a place in that order.
- Report: `reports/mutation/index.html` (open it in a browser: every surviving mutant, in the code). CI
  (`.github/workflows/mutation.yml`) runs it weekly, on pushes and pull requests to main that touch `src/data/` or
  these checks, and by hand; the score is in the job summary, the report is the `mutation-report` artifact.
- A survivor that is a real risk gets a check in `test:data`. One that can't change behaviour (an equivalent mutant)
  is left alone; a survivor that only a check pinning implementation details would kill is left too.

## Roadmap hooks

- **End-to-end encryption** of note contents before they reach the server.
- **Desktop**: code signing / notarization (auto-updates are in place – see [desktop.md](desktop.md#updates)).
- **Images on web** are stored as downscaled data URLs in the store (`src/lib/images.web.ts`); move them to blob storage
  now that sync exists.
