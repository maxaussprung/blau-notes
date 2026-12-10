# Old-data fixtures

One folder per released version (git tag). Each holds notes **saved by that version's own code**, so
`npm run test:olddata` (`scripts/check-olddata.ts`) can prove the current code still opens them complete and
unchanged.

| File | What it is |
| --- | --- |
| `indexeddb.json` | What the release's `src/data/persist.web.ts` stored in IndexedDB (web and desktop app): databases `notes-app` (object store `m`: the TinyBase MergeableStore content, rows `t` and `v`) and `notes-app-local` (device settings) – the names before the rename to Notit (`notit` / `notit-local` since); the app no longer reads them, so the check proves the format under the current names and that the old databases stay untouched. |
| `backup.json` / `backup.zip` | The file the release's "Export backup" writes (`exportBackup()`): plain JSON up to v0.1.0, a zip from v0.1.1. |
| `server-sqlite.json` | The same notes as the sync server stores them: the TinyBase SQLite persister's table (schema + rows) as `server/index.mjs` creates it per user. |
| `expected.json` | What the notes are, read by the release's own code: every table (`tables`), counts, the live spaces, per page its title, path, whether it is alive and its live blocks in order, and the cells of every table block. |

## The sample

The same script for every release (`scripts/olddata/sample.ts`), using only that release's model API: the welcome
space the release seeds on a new device (renamed), plus

- **Work** (teal): headings H1–H3; text with bold, italic (both spellings), strike, inline code, bold italic, a
  web link, bare and `<…>` URLs, an escaped character, a two-line text with umlauts, emoji and a tab; an empty
  text; bullets and numbered items at several indents; checkboxes checked and open; to-dos with and without a due
  date, checked and open; a quote; code with a language (where the release has code languages, v0.1.4+) and plain
  code; a divider; an image (web data URL, half width); a table with header and one without; page links to a
  sub-page and a sub-sub-page; sub-page **Plans** with sub-page **Deep down** (linking back); an edited block.
  In the Trash: a text block, a table, the sub-page **Old ideas** with its content, and a block inside Plans.
- **Home** (pink): links into Work, a trashed to-do, a checkbox, sub-page **Recipes**.
- **Archive** (gold): a sub-page and blocks; the whole space is in the Trash.
- One legacy `feedback` row, as installs from before v0.1.0 still carry.

The clock (from 2026-11-30 09:00 UTC) and the random source are fixed, so a release always produces the same files.

## Adding a release

```bash
git fetch --tags
node scripts/olddata/generate.mjs          # every v* tag without a folder here
node scripts/olddata/generate.mjs v0.1.6   # or just these tags (--force rewrites existing ones)
npm run test:olddata
```

`generate.mjs` `git archive`s the tag into a temporary folder, links this checkout's `node_modules` into it (or
runs `npm ci` there when the tag pins another TinyBase version), runs `sample.ts` with the tag's own
`scripts/model-test/register.mjs` (plus `scripts/olddata/capture.mjs`, which keeps the exported backup file), and
deletes the folder. Commit the new folder.

Never regenerate an existing release's fixtures to make the check pass: they are the record of what that release
saved. If a change rewrites saved data on purpose (a migration), teach `check-olddata.ts` exactly which cells may
change and how.
