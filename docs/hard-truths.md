# Hard truths

What Blau Notes honestly is and isn't right now: what has been parked, what is not tested, and what the project
knowingly lives with. Product and taste rulings ("how should it look or behave") are in the Decisions list in
[`AGENTS.md`](../AGENTS.md); this file is for scope and reality.

One entry per truth, newest first: the date, what is true, why, and what would change it. When one stops being
true, strike it through and say what replaced it – don't delete it.

## Scope

- **2026-12-06 – The native phone app is parked.** There is no App Store, Play Store, TestFlight or APK build and
  nobody is working on one. Max: "Ignore mobile for now". On a phone the app is the web app served by your own sync
  server. *Changes when:* Max brings the phone version back up. What it would take is known: a final app id (still
  the placeholder `com.notesapp.dev`), an Apple Developer membership for iPhone, and a build job next to the
  desktop one.
- **2026-12-06 – Changes are checked in the browser at phone width and desktop width, nowhere else.** Max: "Just
  check mobile and desktop layouts for now". No iOS simulator, no Android, no real devices. So "works on phone"
  means "the layout works at 375 px in Chromium", not "works in the native app". *Changes when:* the phone app is
  unparked.

## Not tested

- **2026-12-06 – Android has never been run.** Not once, on any device or emulator.
- **2026-12-06 – iOS has only ever run in the simulator**, never on a real iPhone, and since the entry above it is
  no longer checked there either. Native-only behaviour (keyboard, long-press drag, the floating menus other than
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
  The schedule is now 21:17 UTC: on time that is late evening (22:17 CET), with the same delay about 06:00 UTC.
  Either way the build should be there in the morning, but work pushed after the run waits a day. *Check:* the
  start times of the first runs after this change.
- **2026-12-04 – The installers are not code-signed.** macOS asks on first launch (right-click → Open) and Windows
  may warn. Updates are signed with the project's own updater key, which is what keeps them safe. *Changes when:*
  someone pays for Apple and Windows signing certificates.

## Known flaws we live with

- **2026-12-04 – On a phone, a key pressed in the instant after Return can be lost**, and Backspace in that instant
  is ignored. Details under "Known limits" in [architecture.md](architecture.md).
