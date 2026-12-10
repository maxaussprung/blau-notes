# Desktop app (macOS, Windows, Linux)

The desktop app is the web build in a native [Tauri](https://tauri.app) window. The installers are small because the app uses the system's web view: about 4–5 MB on Windows, 11 MB on macOS (universal) and 7 MB as .deb / .rpm on Linux; only the self-contained AppImage is larger (about 80 MB).

## Menu

Its menu (New Page, Send Feedback…, Settings…, Undo/Redo, Keyboard Shortcuts, Check for Updates…) lives in the macOS
menu bar and in a menu bar inside the window on Linux. Windows shows no menu bar: the app handles the same keys
itself and Settings → About has **Check for updates** (`NATIVE_MENU` in `src-tauri/src/lib.rs`, `hasNativeMenu` in
`src/lib/desktop.ts`).

## Files and folders (backups)

The app may only touch files it is allowed to (`src-tauri/capabilities/default.json`): anything under the home
folder and, on macOS, `/Volumes/**`. A backup folder picked in Settings can be anywhere else too (`D:\Backups`,
`/mnt/backup`): the folder dialog allows that folder, and `tauri-plugin-persisted-scope` (registered after the fs
plugin in `src-tauri/src/lib.rs`) remembers it across restarts in `.persisted-scope` in the app's data folder.
Without it the daily backup to such a folder would fail from the second launch on. Not yet tried on Windows.

## Prerequisites

mise provides Node and Rust (see [development.md](development.md#dev-setup)); Tauri also needs system pieces mise
can't install (see [Tauri prerequisites](https://tauri.app/start/prerequisites/)):

- **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- **Linux (Debian/Ubuntu):** `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`.
- **Windows:** Microsoft C++ Build Tools ("Desktop development with C++") and WebView2 (preinstalled on Windows 10/11).

## Commands

```bash
mise run web            # terminal 1: dev server on :8081
mise run desktop        # terminal 2: desktop window with live reload
mise run desktop:build  # release build → src-tauri/target/release/bundle/
```

## Releasing a version

Releases happen by themselves (`.github/workflows/desktop.yml`): every night (scheduled 02:00 UTC – 3 am in Central Europe; GitHub may start it hours late) GitHub Actions checks
whether `main` has new commits since the last version tag. If not, nothing happens. If so, it first runs the checks
on that commit – typecheck, lint, the unit checks (`test:*` except the slow `test:model`, including `test:server`)
and the browser tests. Only when they pass does it tag the next patch version (`v0.1.3` → `v0.1.4`), build
installers for macOS (universal), Windows and Linux, sign them for the updater and publish the release – at most
one per day (free runners: the repo is public). A failed check leaves no tag and no draft release behind, so the
next night simply tries again. The release stays a draft until all three builds succeed, so a failed build never
reaches anyone.

- Bigger step: push a tag yourself, e.g. `git tag v0.2.0 && git push origin v0.2.0` – the same checks run, then it's
  built and published the same way, and the nightly versions continue from it (`v0.2.1`, …). If the checks fail,
  nothing is built or released, but your tag stays: fix `main` and the next night releases `v0.2.1`, or delete the
  tag and push it again on the fixed commit.
- Right now: Actions → **Desktop release** → **Run workflow** (the same as the nightly run: it releases only when
  there are new commits since the last tag, and only after the checks pass).
- The version comes from the tag; `package.json` / `app.json` are set from it during the build, so the `version` in
  the repo is only the starting point.
- After a release: record what it saves, so every later version is tested to open it (`test:olddata`). Fetch the
  new tag (`git fetch --tags`), then run `npm run olddata:generate` – it writes
  `scripts/fixtures/versions/<tag>/` for every tag that has none yet, using that release's own code – and commit
  the new folder. This is a manual step (see [hard-truths.md](hard-truths.md)); `npm run test:olddata` reminds you
  which tags have no fixtures.

## Updates

The desktop app updates itself from GitHub Releases (Tauri updater, `src/lib/updater.ts`): it checks shortly after
start, every 6 hours and from the menu (**Check for Updates…**) or Settings → About (**Check for updates**), and
shows a card – "Restart to update" saves the notes, downloads, verifies the signature, installs and restarts. Only
*published* releases count (`releases/latest/download/latest.json`), so a draft is never offered.

The first start of a new version backs the notes up before anything else touches them: into the backup folder
when one is chosen (`notit-before-<version>-….zip`), otherwise as a copy inside the app that Settings →
Backups can restore (see [concepts.md](concepts.md#backups)).

### Signing key

Updates are signed with a key of your own, separate from Apple/Windows code signing (the builds aren't code-signed
yet – see [the README](../README.md#get-it)):

- The public key is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`.
- The private key and its password are the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep a backup of the key file: without it, installed apps can't be updated
  any more (they'd need a manual reinstall with a new key).
- Updater bundles are only made in CI (`src-tauri/tauri.updater.conf.json`), so `mise run desktop:build` needs no
  key.

## Identifiers and where the notes are kept

The app was called Simple Notes, then Blau Notes; since the rename to Notit every identifier is `notit`:

| What | Now | Before the rename |
| --- | --- | --- |
| Tauri `identifier` (decides where the desktop app keeps its data) | `com.maxaussprung.notit` | `com.maxaussprung.simplenotes` |
| `productName` (window title, `Notit.app`, install folder on Windows) | `Notit` | `Blau Notes` |
| Executable (Cargo crate) | `notit` | `simple-notes` |
| IndexedDB databases | `notit`, `notit-local`, `notit-handles`, `notit-images` | `notes-app`, `notes-app-local`, `notes-app-handles`, `blau-notes-images` |
| Unsaved-edits journal (localStorage) | `notit-unsaved:<session>` | `notes-app-unsaved:<session>` |
| Backup file marker / file names | `app: "notit"`, `notit-auto-….zip` | `app: "simple-notes"`, `blau-notes-auto-….zip` |
| Blocks clipboard type | `application/x-notit-blocks` | `application/x-simple-notes-blocks` |
| Page deep link (copied page links) | `notit://page/<id>` | `notesapp://page/<id>` |
| Sync server header | `X-Notit-Sync` (sync keys, encrypted) | `X-Blau-Images` (user names, access keys) |
| iOS bundle id / Android package, Expo `slug` / `scheme` | `com.maxaussprung.notit`, `notit` / `notit` | `com.notesapp.dev`, `notes-app` / `notesapp` |

There was **no data migration** (Max's call): the old storage is never read, moved or deleted. The one thing still
read under the old names are **backups** – files marked `simple-notes` (or `blau-notes`) import as before; that is how
notes from before the rename come back. Sync changed at the same time to sync keys with end-to-end encryption, so
the old server storage (`data/notes.db`, `users.json`, `images/`) isn't read either; notes reach the new server from
the devices that have them.

Where the desktop app keeps its notes (the web view's IndexedDB – one set of databases per notebook, see
[architecture.md](architecture.md#notebooks); Settings → Danger zone shows the folder) and settings:

- **macOS:** `~/Library/WebKit/com.maxaussprung.notit/` (notes) and
  `~/Library/Application Support/com.maxaussprung.notit/` (remembered backup folder access).
- **Windows:** `%LOCALAPPDATA%\com.maxaussprung.notit\` (the WebView2 data under `EBWebView`).
- **Linux:** `~/.local/share/com.maxaussprung.notit/`.

The same paths with `com.maxaussprung.simplenotes` hold the notes of the versions before the rename; they stay there
untouched until you delete them yourself.

### Updating from a version before the rename

The first start of Notit is **empty** (the welcome space only): it can't see what the old version saved. To get the
notes back, either

- **Sync:** Settings → Sync account → I have a sync key, then Download in Settings → Notebooks (or New notebook… → From sync) → the notes come from the server, or
- **Backup:** Settings → Backups → import a backup (`blau-notes-auto-….zip` from the backup folder, or one exported
  before the update) with **Replace everything**.

Everything stored per device is gone the same way and needs setting up again: the backup folder and automatic
backups, the sync server and key (now a 24-word sync key). The web app served by the sync server starts empty in every browser the
same way once the server runs the new version.

**Windows.** The MSI keeps its `upgradeCode` pinned (`1668b0d9-6f87-594e-b835-bb0f87e64d83`, what Tauri derived from
the first product name – UUID v5 of `Simple Notes.exe.app.x64` in the DNS namespace; unpinned it would follow the
product name), so an `.msi` update replaces the old install. The setup `.exe` (NSIS, what the in-app updater uses
when the app was installed with it) has no such code: it recognises an install by its product name. The installer
hook `src-tauri/windows/installer-hooks.nsh` therefore removes an old "Blau Notes" / "Simple Notes" install after
Notit is installed, with that install's own uninstaller (silently, without its app data). Notit installs into a new
folder (`%LOCALAPPDATA%\Notit`, per-user) with its own Start menu entry; the old shortcut goes away with the old app.

**macOS.** The updater replaces the *contents* of the installed bundle in place and keeps its path, so the app stays
on disk as `Blau Notes.app` (Finder shows that name; the menu bar and About say Notit) and restarts fine – Tauri reads
the new executable name from the bundle's `Info.plist`. Rename it to `Notit.app` in Finder if you like, or install
the `.dmg` from the release and delete `Blau Notes.app` (both now are the same app). macOS treats the new
identifier as a new app for folder access: choose the backup folder again.
