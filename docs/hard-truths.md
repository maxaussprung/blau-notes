# Hard truths

What Notit honestly is and isn't right now: what has been parked, what is not tested, and what the project
knowingly lives with. Product and taste rulings ("how should it look or behave") are in the Decisions list in
[`AGENTS.md`](../AGENTS.md); this file is for scope and reality.

One entry per truth, newest first: the date, what is true, why, and what would change it. When one stops being
true, strike it through and say what replaced it – don't delete it.

## Scope

- **2026-12-10 – The new-key limit's IP hash is not anonymous.** For `NEW_ACCOUNTS_PER_DAY` the sync server keeps,
  for a day, the SHA-256 of the address a new sync key came from – without a secret, so an IPv4 address can be found
  again by trying every address. Parked by Max. *Changes when:* the fix is unparked – hash with a random secret kept
  only in memory and replaced every day.

- **2026-12-10 – The phone app is back, iPhone first.** ~~The native phone app is parked~~ (2026-12-06 entry
  below). The iPhone app is built from this repo and checked in the iOS Simulator; Max installs it on his own
  iPhone with a free Personal Team, which has to be re-installed every 7 days, until there is a paid Apple
  membership. Still no App Store, TestFlight or Play Store build, and no build job. *Changes when:* a paid
  membership (TestFlight / App Store), or Android is taken up.

- ~~**2026-12-06 – The native phone app is parked.**~~ Replaced 2026-12-10 by the entry above. There is no App Store, Play Store, TestFlight or APK build and
  nobody is working on one. Max: "Ignore mobile for now". On a phone the app is the web app served by your own sync
  server. *Changes when:* Max brings the phone version back up. What it would take is known: the app id is
  `com.maxaussprung.notit` (no longer a placeholder), an Apple Developer membership for iPhone, and a build job
  next to the desktop one.
- ~~**2026-12-06 – Changes are checked in the browser at phone width and desktop width, nowhere else.**~~
  Replaced 2026-12-10: phone-app changes are also checked in the iOS Simulator; everything else still only in
  the browser at both widths. The phone app's behaviour has no automatic tests – only its file and image code
  runs in the node checks (`test:nativefiles`, with expo-file-system stubbed). Max: "Just
  check mobile and desktop layouts for now". No iOS simulator, no Android, no real devices. So "works on phone"
  means "the layout works at 375 px in Chromium", not "works in the native app". *Changes when:* the phone app is
  unparked.

## Not tested

- **2026-12-10 – A window per profile has never opened in the real desktop app.** Open, Add profile…, Delete this
  profile… closing its window, the window title, reopening the windows open at quit, the menu going to the window
  in front and "Show in Finder / Explorer" are checked against a stubbed Tauri API in Chromium (a page per window)
  and with `cargo check`, not in a running Tauri build (WebKit / WebView2). Whether quitting the app leaves each
  window's record in place – so the next start reopens it – depends on Tauri not sending a close request per window
  on quit; that is untested. *Changes when:* Max tries it in a build, or the desktop window joins the automatic
  tests.

- **2026-12-07 – Image files in the desktop window's storage are only tested in Chromium.** The new image store
  keeps Blobs in IndexedDB; the browser tests prove it in Chromium, but the installed desktop app uses the system
  web view (WebKit on macOS and Linux, WebView2 on Windows). Image sync between the desktop app and a server on
  another origin relies on the server's CORS answers, also only tested from Chromium.

- **2026-12-07 – Old data is tested on the web storage path only.** `test:olddata` opens notes saved by every
  release as IndexedDB (web and desktop app) and as the sync server's SQLite table; the phone app's expo-sqlite
  storage is not tested. Images are covered as web data URLs, not as phone image files
  inside a backup.
- **2026-12-06 – Android has never been run.** Not once, on any device or emulator.
- **2026-12-06 – iOS has only ever run in the simulator**, never on a real iPhone ~~, and since the entry above it is
  no longer checked there either~~ (checked in the simulator again since 2026-12-10; Max's own iPhone is the first
  real device). Native-only behaviour (keyboard, long-press drag, the floating menus other than
  `/`) may be broken without anyone noticing.
- **2026-12-06 – The desktop window itself is not part of the automatic tests.** The browser tests run in Chromium;
  the installed app uses the system web view (WebKit on macOS and Linux, WebView2 on Windows). Differences between
  them are found by Max using the app, as with the icons on Windows.

## Releases

- **2026-12-06 – Whatever is on `main` reaches installed desktop apps within a day, without a human looking at
  it.** ~~The only gate is the checks run before a push.~~ Since 2026-12-06 the release itself runs typecheck,
  lint, the unit checks and the browser tests first and releases nothing when one fails – but nobody looks at
  the app before it ships. A bad push is fixed by pushing a fix, not by pulling a release.
- **2026-12-07 – When the daily release starts is not ours to control.** Scheduled for 03:17 UTC, GitHub started
  the runs of 5 and 6 December at about 12:00 UTC – in the afternoon for Max, who wants the build in the morning.
  Max set it to 3 am his time (02:00 UTC; 4 am in summer time, cron is UTC only). If GitHub is as late as before,
  it still lands around 11:00 UTC. *Check:* the start times of the first runs after this change; if they are
  late again, schedule it earlier by the delay.
- **2026-12-07 – A push that changes a workflow file while the release checks run makes that release fail at
  tagging.** GitHub refuses to let the run tag a commit that is no longer the tip of `main` when workflow files
  differ (seen once, v0.1.5, second attempt; the cause is inferred from one failure and one success). Nothing is
  published; the next run releases. Don't push workflow changes while a release run is going.
- **2026-12-07 – Fixtures for a new release are made by hand.** `test:olddata` checks that notes saved by every
  released version still open unchanged, but only for versions whose fixtures were generated and committed
  (`npm run olddata:generate` after the tag exists). The nightly release can't do it itself: the tag is
  made after the checks, and the run doesn't commit to `main`. Until someone runs the command, the newest
  release is not covered (the check prints which tags are missing when run where tags are fetched; CI checks out
  without tags, so it doesn't). Covered today: v0.1.0 – v0.1.5. *Changes when:* a job after the release
  generates and commits them (or opens a PR).
- **2026-12-04 – The installers are not code-signed.** macOS asks on first launch (right-click → Open) and Windows
  may warn. Updates are signed with the project's own updater key, which is what keeps them safe. *Changes when:*
  someone pays for Apple and Windows signing certificates.

## Known flaws we live with

- **2026-12-10 – TinyBase's auto-load and save replace the notes instead of merging them; we don't use them for notes.**
  `startAutoLoad()` of the IndexedDB persister reads the saved notes once a second and, when they changed (also by
  this window's own save), puts them in place of the store's content (`setMergeableContent`), even on a mergeable
  store. The copy it read is a moment old, so keys typed in that moment were lost – seen as cut text while a
  profile synced. Its save likewise writes the store as it is, so with two windows of one profile the one that was
  behind put older text back on disk. `persist.web.ts` loads once, then merges only newer cells itself, and saves by
  merging with what is saved in one transaction (same format, so older versions still read it). The profile's device-local
  values (a plain store, written a few times per session) still go through it, so one of those can in theory step
  back to its saved value. *Changes when:* TinyBase merges on auto-load for mergeable stores.

- **2026-12-10 – With several windows open, a day's automatic backup can be written twice.** Each window checks
  whether today's backup is due; they share that answer only through the device's storage, which another window
  sees about a second later. Two windows checking at the same moment both write it – an extra file, never a missing
  one. *Changes when:* the extra files bother someone (a lock across windows would fix it).

- **2026-12-10 – A lost sync key can't be recovered.** Sync is end-to-end encrypted with a key of 24 words and has no
  accounts, passwords or reset. Whoever loses every device and the words loses what was only on the server; whoever
  has the words has the notes. *Changes when:* never, by design – the app must make writing the words down easy.
- **2026-12-10 – A synced profile syncs only while it is open in a window.** A window holds one profile, so a
  profile without a window catches up the next time it is opened. *Changes when:* profiles sync in the background
  without being open.
- **2026-12-10 – A sync key from before profiles may hold several notebooks; the app uses only the first.** Sync
  keys made while profiles were notebooks can have more than one on the server. "I have a sync key" takes the first
  in the server's order and leaves the others there, unseen; they count towards the key's storage until "Delete
  everything on the server". *Changes when:* someone needs one of the others back (Max's test data only so far).
- **2026-12-10 – "Official Notit server" points at a placeholder.** `OFFICIAL_SYNC_SERVER` (`src/config`, set with
  `EXPO_PUBLIC_SYNC_SERVER` at build time) is `https://sync.notit.app` until the official server runs; choosing it
  before then says the server can't be reached. *Changes when:* the server is up and its address is set.
- **2026-12-10 – Every app start fetches each synced profile again from its latest snapshot.** The device doesn't
  remember how far it got, so a start downloads the snapshot plus the changes after it (compressed; images are not
  fetched again). Fine for notes; it shows on slow connections with big profiles. *Changes when:* the cursor and
  the server's state are kept with each profile on the device.
- **2026-12-10 – The rename to Notit moved the storage: the first start after it is empty on every device.** Max
  wanted every name and identifier to be Notit and explicitly no data migration. The desktop app's data folder
  (`com.maxaussprung.notit`), the IndexedDB databases (`notit`, `notit-local`, `notit-handles`, `notit-images`) and
  the browser's storage keys are new, so desktop apps and the web app open with the welcome space only, and the
  per-device settings (backup folder, sync server and key) are gone too. Nothing is deleted – the old
  storage stays untouched where it was – but the app never reads it. The notes come back through sync (from a device that still has them, now with a sync key)
  or by importing a backup (old backup files still import). `test:olddata` now
  says the old databases are not read instead of opening them. *Changes when:* never for this rename; a future
  rename should decide again whether to migrate.
- **2026-12-07 – Image files are never deleted, so they accumulate.** Images are kept as separate files in their
  original quality (IndexedDB `notit-images` on each web/desktop device, encrypted in the sync
  server's database). Nothing deletes them on their own: not the Trash, not "Delete forever" (on the server only deleting
  everything stored for the sync key does) – the simplest behaviour
  that can never lose a picture that some block, backup or other device still needs. Big photos add up on every
  device and on the server. *Changes when:* someone writes a clean-up that is provably safe across devices and
  backups (e.g. only files no block anywhere refers to, long after their last use), or space becomes a problem.
- **2026-12-07 – ~~Images only sync once the server has been updated.~~** Replaced 2026-12-10: sync itself is now
  the new end-to-end encrypted protocol, so nothing syncs (notes or images) until the server runs it – an app and a
  server must both be on the sync-key version. Backups made on the device that added an image always contain it.
- **2026-12-10 – iPhone photos stay HEIC, which some devices can't show.** The phone adds a photo as the library's
  original file, as Max ruled for images; most iPhone photos are HEIC. Safari and the macOS desktop app show it;
  Chromium-based browsers and the Windows desktop app don't, and show a broken image instead. *Changes when:* Max
  prefers a JPEG copy for HEIC photos (iOS can hand one over, at the cost of re-encoding).
- **2026-12-10 – Phone images picked before the image store stay on the phone.** `doc:images/…` files from the
  old phone app still show there and go into its backups, but they are not synced and other devices show them as
  missing. Moving them to `img:` files would be a data migration (ask first).
- ~~**2026-12-07 – Images added on the phone app stay on the phone, and the phone app doesn't show web/desktop
  images.**~~ Replaced 2026-12-10: the phone keeps `img:` files in its own image store and syncs them like web
  and desktop (checked in the iOS Simulator against a local sync server).

- **2026-12-07 – Without a backup folder, the copy made before an update lives next to the notes.** On desktop and
  in browsers with no backup folder chosen (and in Chromium after a restart, until the browser gives its OK to the
  folder again) the pre-update backup is kept in the app's own storage, and only the newest one. It protects
  against an update that damages the notes, not against losing the app's data as a whole (cleared browser data, an
  uninstall that removes app data). *Changes when:* a backup folder becomes the default, or Max wants more copies.

- **2026-12-07 – The backup folder grows without limit.** Automatic backups are never deleted by the app any more:
  one file per day the app is opened (plus one each time "Back up now" or a new folder is chosen), all kept. Max
  chose this over "keeps the last 30" so no backup is ever lost by the app. Cleaning the folder up is the user's
  job. *Changes when:* Max wants the app to tidy up again (e.g. thin out old ones), or a folder gets too big.
- **2026-12-04 – On a phone, a key pressed in the instant after Return can be lost**, and Backspace in that instant
  is ignored. Details under "Known limits" in [architecture.md](architecture.md).
