# Architecture

## App

- `app/` – Expo Router screens: `page/[id]`, `todos`, `trash`, `settings`; `feedback` and `shortcuts` only open
  their dialog (`src/ui/FeedbackModal.tsx`, `src/ui/ShortcutsModal.tsx`, both on `src/ui/Dialog.tsx`) over the home
  page; `_layout.tsx` is the shell (sidebar on wide screens, drawer on phones, at most one dialog over the page).
- `src/data/store.ts` – one TinyBase **MergeableStore** (CRDT) + indexes. Tables: `spaces`, `pages`, `blocks`,
  `tableRows` / `tableCols` / `tableCells` (table blocks' content, merged per cell – `src/data/tables.ts`) (plus
  legacy `feedback` rows from older versions, listed in the Feedback dialog until sent to GitHub or removed).
- `src/data/persist.ts` / `persist.web.ts` – SQLite on native, IndexedDB on web; one set of databases per notebook
  (below).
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
  Both draw on the same lines: a hidden copy of the text sizes the field, and on iOS the field is lifted by half the
  line's extra height, because iOS draws a Text's glyphs that much higher than a field's (`src/lib/editText.ts`;
  table cells alike). On iOS the empty block's hint is that copy, not the field's own placeholder – `npm run test:inlinerender`.
  `undo.ts` keeps one undo history of this device's edits (told apart by their HLC stamps; synced and loaded changes
  are never undone) – `npm run test:undo`.
- Dropdowns under a block (`/` menu, page picker, ⌘K, Move to…, code language, table cell picker) are
  `FloatingMenu`s (`src/editor/Floating.tsx`): PageEditor draws them in one layer over the page content, under their
  anchor or above it without room below, capped to the visible page (above the keyboard on phones). Web and native alike.
  Placement is `src/lib/floatFrame.ts` (`npm run test:floatframe`); its wrapper stays one native view from the hidden
  first frame on, or iOS takes the focus from the link menu's search field and the menu closes at once.
- Code blocks: the block row's optional `lang` cell (`html`, `css`, `js`, `ts`, `xml`, `java`, `sql`; empty = plain text).
  `src/lib/codeLangs.ts` (ids, labels, aliases, fence parsing), `src/lib/codeHighlight.ts` (Prism core with only
  those grammars, tokens memoised, nothing over 20,000 characters), `src/editor/CodeBlock.tsx` (coloured text, the
  language label and dropdown). Unfocused code is coloured on every platform; while editing on web a coloured mirror
  sits under the field's transparent text (native edits plain) – `npm run test:code`.

## Notebooks

- A notebook is one MergeableStore's worth of notes (everything above) with its own storage inside the app. A page
  (window, tab) shows exactly one: `store`, `localStore`, the undo history and the persister belong to it.
  Switching saves and loads the page again (`reloadInto()` in `src/lib/notebookWindows.ts`; native: the
  layout resets the stores and loads again in place).
- `src/data/notebooks.ts` – the list (`notebooks` table of `deviceStore`: `{ name, createdAt, order }`), names
  (checked: needed, ≤ 60 characters, unique ignoring case), which one a window opens (`chooseNotebook()`: the one in
  the address `/?notebook=<id>`, the one this window showed before a reload – sessionStorage – the one opened last
  on this device, the first) and `storageNames()`: "My notes" (id `main`) keeps IndexedDB `notit` / `notit-local`,
  the journal prefix `notit-unsaved:` and SQLite `notit.db`, so nothing moved; another notebook gets
  `notit-nb-<id>` / `notit-nb-<id>-local` / `notit-nb-<id>-unsaved:` / `notit-nb-<id>.db`. The prefixes never
  overlap, so a journal is only replayed into its own notebook.
- `deviceStore` (`src/data/local.ts`, IndexedDB `notit-notebooks`; native: table `device` in `notit.db`) holds the
  list and what belongs to the device: the notebook opened last, the sidebar width, backup on/off, the backup folder,
  the last backup, "backup due", the dismissed web hint. It is loaded first (`startDevicePersistence()`), then the
  notebook. The first start with notebooks makes the existing notes "My notes" (`ensureRegistry()`) and copies the
  device values that used to live in `notit-local` over once (`adoptDeviceValues()`; values the device already has
  win). `localStore` stays per notebook: `pristine` / `seedSpaceId`, `lastVersion`, the pre-update copy. The sync
  account and which notebooks sync are the device's (see Sync).
  Several windows share `deviceStore`, so it is a MergeableStore and each window merges what the others saved
  (once a second and right before each of its own saves) – TinyBase's own loading would replace the store, and a
  window saving just before it saw another's new notebook would drop it.
- Image files stay in one store for all notebooks (`notit-images`): they are named by their content, so a file is
  the same whichever notebook refers to it, and nothing is ever deleted (see Images).
- `src/data/notebookActions.ts` – switch, "New notebook…" (adds it and opens it; `seedFirstRun()` gives a new
  notebook one empty space named after it instead of the welcome space), delete: a backup of the notebook first
  (`saveSafetyBackup`, `notit-<name>-before-delete-….zip`) – nothing is deleted if it fails – then off the list,
  other windows get `LEAVE_WAIT_MS` to notice (`watchOpenNotebookRemoved()`: they stop saving and open another),
  then its databases and journals go (`removeNotebookStorage()`). Never the last one. Only this device's copy goes:
  taking it off the list stops its sync in every window (`startSync()` follows the list) before its data is
  removed; a synced notebook stays on the server, so `notOnDevice()` offers it again ("Not on this device").
- Backups of every notebook: `backUpNow()` (daily and "Back up now") writes the open notebook from memory and reads
  each other one once from its storage (`readNotebookTables()`), one file per notebook named after it.
- Desktop windows (`src/lib/notebookWindows.ts`): "Open in new window" makes a `WebviewWindow` labelled `nb-<id>`
  at `/?notebook=<id>`, titled with the notebook's name (or focuses it); every window sets its title to its
  notebook. `src-tauri/capabilities/default.json` allows windows `main` and `nb-*`; the native menu is sent to the
  focused window only (`src-tauri/src/lib.rs`), and `onMenuAction()` listens to its own window.
- UI: `src/ui/NotebookSwitcher.tsx` (top of the sidebar: switch, "New notebook…", "Manage notebooks…"),
  `src/ui/NotebookList.tsx` (Settings → Notebooks: rename, delete, open in a new window, the sync switch, the
  server's notebooks with Download / delete from the server; `showNotebookList()` scrolls it into view and focuses
  its heading), `src/ui/PromptDialog.tsx` (name), `src/ui/StorageSection.tsx`
  (Settings → Danger zone), `src/ui/WebStorageNotice.tsx` (web app only). Checks: `npm run test:notebooks`
  (`scripts/check-notebooks.ts`, on the real IndexedDB persister over a fake IndexedDB) and `e2e/notebooks.spec.ts`.

## Sync

Sync is end-to-end encrypted and needs no account: a **sync key** of 24 words is all a device needs (like Brave
Sync). The server stores encrypted blobs it can't read or merge; devices do the merging.

- **The key** (`src/lib/syncKey.ts`): 256 random bits written as 24 BIP39 words (English list, the last word holds a
  checksum; also the text of a QR code). Typing is forgiving: any case, line breaks, numbering, or just the first
  four letters of each word. HKDF-SHA256 derives an **auth token** (the server stores only its SHA-256, the account
  id), a **content key** (XChaCha20-Poly1305: notes, notebook names, image files) and an **image-name key**.
  Each sealed blob is `1 · 24-byte nonce · ciphertext+tag` and is bound to its place (`notebook <id> segment`,
  `… name`, `… image <name>`) as associated data, so the server can't move blobs between notebooks or kinds.
  Libraries: `@noble/ciphers`, `@noble/hashes`, `@scure/bip39` (audited, pure JS, MIT; the BIP39 word list is
  MIT too) – the same code in browsers, the Tauri web view and Hermes; random numbers come from
  `crypto.getRandomValues` (Hermes has none: `src/lib/cryptoPolyfill.ts`, imported first by `app/_layout.tsx`, takes it from `expo-crypto`).
- **Account → notebooks** (`src/data/syncClient.ts`): `connect(server, key, { create })` opens (or makes) the
  account; `listNotebooks()`, `createRemoteNotebook(name, id?)`, `renameRemoteNotebook()`,
  `deleteRemoteNotebook()`, `usage()`, `deleteAccount()`, `onNotebooksChanged()`, `close()`, and
  `syncNotebook(id, store, { onStatus, onMerged, images })` → `{ kick, stop }`. A notebook has a random id (32 hex)
  and an encrypted name. Failures are `SyncError`s with a `kind` and a message the app can show as it is
  ("Your 1 GB on this sync server is full. …").
- **Syncing a notebook** (`src/data/notebookSync.ts`): the server keeps numbered **segments** per notebook. *Pull*:
  everything after the device's cursor is fetched, decrypted and merged into the store (TinyBase cell stamps decide);
  a device behind the latest snapshot gets the snapshot first. *Push*: a shadow store holds what the server has
  (everything pulled and pushed this session); cells whose stamp is newer locally go up as one changes segment, a
  moment after the last edit – edits made offline or before a restart are found the same way after the first pull.
  *Compact*: after 50 uncovered segments (or more bytes than the snapshot), a device whose cursor is the head
  uploads the shadow as a snapshot covering its cursor; the server stores it and deletes what it covers in one
  transaction and refuses a snapshot older than the stored one, so a device that is behind always finds either the
  segments or a snapshot holding them. One long-poll per account (`GET /v1/live`) tells every open notebook when its
  head moves, so changes show on other open devices within a second or two; failures are retried quietly, waiting
  longer each time. The cursor isn't kept: each session starts from the latest snapshot.
- **The app's side** (`src/data/syncSettings.ts`, `src/data/sync.ts`): one account per device – `deviceStore`
  values `syncServer` / `syncKey` – and per notebook the cells `sync` (on/off), `syncId` (its server id: a new one
  each time it starts syncing; for a notebook from sync, the server's id – usually its local id too; forgotten with
  `markLocalOnly()`), `syncName` (the server's name as last seen or set) and `syncRename` (renamed here, the name not on the server yet). `turnOnSync(server, words, create)` connects before anything
  is saved (a key the server doesn't know: "This sync key isn't known on this server…"); `turnOffSync()` forgets
  the account and every notebook's sync cells; `deleteEverything()`, `syncUsage()`; `setNotebookSync(id, on)` – on:
  `createRemoteNotebook(name, syncId)` under `accountFreeName()` (a name the account has → the next free "Name 2",
  renamed here too); off: `deleteRemoteNotebook()` (already gone counts as done), then local only
  – a notebook syncs on all devices or none; `renameEverywhere()` for every rename in Settings (a synced one: a name
  the account has is refused, `accountNameTaken()`; offline it isn't checked) and then `renameOnServer()` (it is
  renamed on all devices; offline it stays pending in `syncRename`, no error),
  `deleteOnServer()` (only for a server notebook that isn't on this device – the trash on a local row never touches
  the server); `notebooksToDownload()` / `downloadNotebook()` – syncs the remote notebook into a temporary
  store until its first pull is merged (`onProgress` from the cursor and head of each page), writes it into the new
  notebook's storage (`writeNotebookContent()`, persist*.ts), then adds it to the list (same id unless taken; a
  name taken here gets the next free number, here only). Each window keeps one account connection; `startSync()` (app/_layout.tsx) follows the
  device store and syncs the open notebook when sync is on and the notebook syncs. `catchUp()` runs on
  start, on every `onNotebooksChanged()`, when the open notebook is synced again while a rename is pending, and for
  Settings' list: it sends pending renames (only of notebooks still on the server), then makes the account's names
  unique (`dedupeAccountNames()`: in the server's list order – the order made – the first keeps a name, later ones
  get the next name nobody in the list has; it reads only that list, so every device sends the same renames, and a
  list without duplicates sends none – no back and forth; a rename that fails is worked out again next time), then
  `reconcileRemote()`: a synced notebook takes the server's name (unless a newer rename here is pending; a name a
  local-only notebook here has gets the next free number, here only); gone from the server → local
  only (the server id forgotten), quietly – the 'gone' answer of a live sync only triggers it, no error shows. Status in `statusStore` (`status`, `detail`, `kind`): connecting → syncing → synced, offline, refused, error
  (`kind` e.g. `full`); the switcher and Settings map it to a state (`notebookState()`); a synced notebook not open in this
  window is "waiting". The official server's address is `OFFICIAL_SYNC_SERVER` (`src/config`,
  `EXPO_PUBLIC_SYNC_SERVER` at build time). UI: `src/ui/SyncSection.tsx` (Settings → Sync account, with
  `src/ui/NotebookList.tsx` under it), `src/ui/SyncKeyCard.tsx`
  (words + QR code via `qr`, MIT), `src/ui/NewNotebookDialog.tsx`, `src/ui/SyncStatus.tsx`, the switcher.
- `server/` – the sync server (Node's own `http` and `sqlite`, no packages): `app.mjs` (the protocol, described at
  its top), `index.mjs` (env, start). One SQLite file `DATA_DIR/sync.db`; 1 GB per sync key (`QUOTA_MB`), counting
  segments and images; new sync keys rate-limited per IP and day (`NEW_ACCOUNTS_PER_DAY`, 0 = closed). It also
  serves the web build. Per sync key it keeps one date, `last_seen` (the day, UTC, written at most once a day), and
  no other date or time; older databases are migrated at start (`created_at` → `last_seen`, then dropped). Deploy and security notes: [deploy.md](deploy.md); details: [server/README.md](../server/README.md).
- Checks: `npm run test:e2ee` (key, vectors, encryption, two devices converging online / offline / across a
  compaction, images, against the real server in-process), `npm run test:sync` (the device's account and notebooks,
  turning on/off, From sync, renames and deletions both ways, full server, deleting everything – against the real
  server in-process), `e2e/sync.spec.ts` (the screens on two browser contexts, phone and desktop width),
  `npm run test:server` (the endpoints, quota, rate limit, compaction safety, the day last seen, the migration,
  error logs without ids).
- First run (`src/data/firstRun.ts`, `npm run test:firstrun`): a new device seeds a welcome space and is `pristine`
  (device-local) until its first **local** edit – told apart from merged-in changes by the HLC stamp, like undo;
  tree repairs don't count. After the first successful sync, a still-pristine device whose account brought other
  spaces moves the welcome space to the Trash (not deleted for good). The flag is read at that moment, so editing
  the welcome space while sync is still connecting keeps it.

## Images

- Pictures keep their original quality: the picked file itself (same bytes, same format, no downscaling) is kept
  **outside the notes store**; the image block's `image` cell holds only a content-addressed reference,
  `img:<sha256 of the bytes>.<ext>` (`src/data/imageRefs.ts`). The part after `img:` is the file's name on the device's
  image storage and (as the whole reference) in a backup's `images`; on the sync server it is hidden behind an HMAC
  (see Sync below). Same bytes, same name – a file is stored once and anyone holding it can check it.
- Web and desktop: `src/lib/images.web.ts` hashes the picked file (Web Crypto; a pure-JS SHA-256 in
  `src/lib/sha256.ts` where it is missing, e.g. the web app over plain http on a home network) and puts it into
  the IndexedDB database `notit-images`, object store `images`, Blobs keyed by name
  (`src/lib/imageStore.web.ts`). Blocks show it through object URLs (`src/lib/imageUrls.ts`): one per file while
  any block shows it, revoked a moment after the last one lets go. Resizing (drag the right edge) is unchanged.
- At most 50 MB per image (`MAX_IMAGE_BYTES`); a bigger file isn't added and the editor says so in plain words.
- Older images keep working unchanged, with no migration: data URLs in the store (web, before this) and
  `doc:images/…` files (iOS/Android, picked before the phone's image store). Pasted web images stay links.
- A block whose file isn't on this device (yet) shows a calm placeholder of the image's size, "Image not on this
  device yet", instead of a broken picture; it turns into the picture as soon as the file arrives.
- iOS/Android keep `img:` files in the folder `notit-images` in the app's Documents (`src/lib/imageStore.ts`, the
  same interface as the web store: write takes the bytes, read gives the file). A picked image is the photo
  library's own file (`preferredAssetRepresentationMode: Current`: a PNG stays the same bytes, a HEIC photo stays
  HEIC), named by the SHA-256 of its bytes. A file is written as `<name>.part` and then renamed, so a half-written
  file never counts as there. Blocks show the file's `file://` URI.
- Files are never deleted automatically – not on the device, not on the server, not when the block goes to the
  Trash or is deleted forever. They can accumulate; see [hard-truths.md](hard-truths.md).
- Sync (`src/data/imageSync.ts`, started by each notebook's sync): after every pull that brought changes, and shortly
  after any image reference changes, each image the notes refer to (also in the Trash) is checked once per session
  with the notebook's encrypted image files on the server (`HEAD / GET / PUT /v1/notebooks/<id>/images/<n>`, where
  `<n>` is an HMAC of the image's name under the image-name key – a plain hash could be matched against known
  pictures; the bytes are sealed with the content key). Here but not on the server → upload; on the server but not
  here → download, decrypt, kept only if its bytes match its name. What can't be done yet (the other device hasn't
  uploaded it, offline, unknown key, full) is retried quietly, waiting longer each time (5 s doubling up to 5 min),
  without messages. It all runs in the background and never blocks typing.
- Backups (`collectImages()` / `prepareImport()` in `src/lib/backupIO.web.ts`): the `img:` files the notes refer to
  go into the backup JSON's `images`, base64 of the original bytes, keyed by reference. Import (merge and replace)
  writes each file back whose bytes match its name and that isn't here already; damaged entries are left out. A file
  not on the device when the backup is made (not synced here yet) can't be in it. iOS/Android backups keep their
  `images/<name>` entries; older versions ignore the `img:` entries (their blocks would show a broken image there).
- `npm run test:images` (`scripts/check-images.ts`): references, hashing, the store, object URLs, adding a file,
  backups byte-identical, sync against a fake transport; `npm run test:e2ee` the encrypted one. `npm run test:server` checks the endpoints;
  `e2e/images.spec.ts` checks big PNG/JPEG files end to end, a backup round trip, and two browsers syncing through
  a real server.

## Startup

- `startPersistence()` rejects when the saved notes can't be read or nothing can be written (TinyBase only reports
  load errors, so `persist.web.ts` collects them; a brand-new, empty database is not an error). The app then shows
  "Your notes couldn't be opened" with Try again – no welcome space, no sync, no editor, so nothing is saved over
  the notes.

- Unsaved-edits journal (web and desktop, `persist.web.ts`, `npm run test:persist`): a save to IndexedDB is
  asynchronous and edits made during it wait for the next one, which can't start once the page is going away
  (reload, tab closed, phone killing the page). So every edit made in this session is also written synchronously
  to localStorage (`notit-unsaved:<session>`; another notebook: `notit-nb-<id>-unsaved:<session>`) and dropped once
  a finished save includes it. The next start of that notebook merges any journal left behind into the loaded notes (by each cell's stamp, so it never overrides anything newer),
  saves, and removes it. The native SQLite persister has no journal yet.

- Other windows' saves (web and desktop, `persist.web.ts`, `npm run test:persist`, `e2e/sync-typing.spec.ts`): the
  open notebook is loaded once; after that, once a second the window reads what is saved and merges in only the
  cells that are newer there (by stamp, `newerChanges()`), so other windows and tabs of the same notebook show up.
  TinyBase's auto-load is not used for the notes: it puts the saved copy in place of the notes in memory, and that
  copy is always a moment old (often this window's own last save), so keys typed meanwhile were lost. Saving merges
  too (`saveMerged()`, `npm run test:notebooks`): in one IndexedDB transaction it reads what is saved, merges what is
  newer there into the notes and writes the result, so a window that hasn't seen another's newest keys yet can't put
  older text back on disk (TinyBase's own save, which writes the store as it is, only creates a brand-new database).
  The notebook's device-local values (`localStore`, a plain store, written rarely) still use TinyBase's auto-load and
  save.

- Backup before an update (`startPreUpdateBackup()` in `src/data/backup.ts`, `npm run test:preupdate`): right after
  the notes load – before the welcome space, `repairTree()` and sync – the app compares its version
  (`expo-constants`, set from the release tag) with `lastVersion` in the device-local store. If they differ (or
  nothing is recorded but there are notes: installs from before this existed), it snapshots the tables at once and
  zips/writes them a second later, so the app shows without waiting. Folder ready → a file in the backup folder;
  otherwise `keepPreUpdateCopy()` puts the zip into IndexedDB (`notit-handles`, key `preUpdateCopy` – another
  notebook: `preUpdateCopy:<id>` – replacing the previous one; `preUpdateCopyAt` / `preUpdateCopyVersion` in the
  notebook's local store drive the Settings row). Each notebook does this when it is first opened in a new version.
  `lastVersion` is written only after that succeeded; a failure is logged and the next start tries again.

## Old data

- `npm run test:olddata` (`scripts/check-olddata.ts`) proves the current code opens notes saved by every released
  version complete and unchanged: for each `scripts/fixtures/versions/<tag>/` it opens the saved IndexedDB content
  the way the app starts (`persist.web.ts`, then the start-up repairs), imports that release's exported backup,
  round-trips a backup, and merges in the sync server's stored form – each time comparing every cell, the live
  blocks of every page in order, trash state and table cells with `expected.json` (written by the old release),
  plus the tree invariants. Releases before the rename to Notit saved under other IndexedDB names, which the app
  no longer reads (no migration): for those the check states that the app starts empty and leaves the old
  databases untouched, and opens the same content under the current names to prove the format still reads.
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
