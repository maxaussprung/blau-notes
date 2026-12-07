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
  new tag (`git fetch --tags`), then run `node scripts/olddata/generate.mjs` – it writes
  `scripts/fixtures/versions/<tag>/` for every tag that has none yet, using that release's own code – and commit
  the new folder. This is a manual step (see [hard-truths.md](hard-truths.md)); `npm run test:olddata` reminds you
  which tags have no fixtures.

## Updates

The desktop app updates itself from GitHub Releases (Tauri updater, `src/lib/updater.ts`): it checks shortly after
start, every 6 hours and from the menu (**Check for Updates…**) or Settings → About (**Check for updates**), and
shows a card – "Restart to update" saves the notes, downloads, verifies the signature, installs and restarts. Only
*published* releases count (`releases/latest/download/latest.json`), so a draft is never offered.

The first start of a new version backs the notes up before anything else touches them: into the backup folder
when one is chosen (`blau-notes-before-<version>-….zip`), otherwise as a copy inside the app that Settings →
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

## Old-name identifiers (Simple Notes)

The app used to be called Simple Notes (and Notes). Identifiers that existing installs and data depend on keep the
old names on purpose: the Tauri `identifier` (`com.maxaussprung.simplenotes` – it decides where the desktop app
stores notes), the Windows MSI `upgradeCode` (pinned to the value derived from the old product name so installers
upgrade in place), the iOS/Android ids, Expo `slug`/`scheme`, IndexedDB names, the backup magic
`app: "simple-notes"` (imports accept both names) and the blocks clipboard MIME type.
