# Concepts

How Notit is organised and what each feature does. Keys are listed in full in [shortcuts.md](shortcuts.md).

## Notebooks

- **Notebook** – a whole set of spaces: what the app held before there were notebooks. A device can have several
  (e.g. personal and work); each keeps its own spaces, pages, Trash and primary space, and syncs or not. Nothing is
  shared between them, and a link only points into the notebook it is in.
- **Switcher** – at the top of the sidebar, above the spaces: the open notebook's name. It opens a dropdown that
  hangs from it (over the sidebar, nothing below moves) and only switches: the notebooks of this device (the open
  one ticked, a small cloud for each that syncs, showing its state), "New notebook…" and "Manage notebooks…", which
  opens Settings at the notebook list. Esc or a press outside closes it.
- **Settings → Notebooks** – under the sync account, always shown: one row per notebook of this device (the open
  one ticked) with its actions – "Open in new window" (desktop app, not the open one), Rename, Delete – and, while
  sync is on, its sync state and switch at the end of the row (see Sync). "New notebook…" under the list. On a phone
  the state wraps under the name and the buttons keep their full touch height.
- **Switching** – picking another notebook loads the app again in it, in the same window or tab; a reload stays
  in it, and the next start opens the one opened last on this device.
- **New notebook…** offers **Empty notebook** – a name (needed, at most 60 characters, not one that's already taken),
  then it opens with one empty space named after it, no welcome tour – and **From sync** (see Sync).
- **Desktop app: a window per notebook** – "Open in new window" opens the notebook in its own window titled with its
  name (or brings that window to the front). Every window has its own notes in memory, undo and saving; the menu acts
  on the window in front.
- **Delete** – asks first, naming how many pages go ("“Work” and all its 12 pages will be deleted from this
  device…"), then saves a backup of that notebook (into the backup folder, else as a download / a file you pick on
  the desktop) and only then deletes it from the device. If the backup can't be saved, nothing is deleted. The last
  notebook can't be deleted. Another window showing it opens another notebook.
- **Storage stays inside the app** – no folder to choose: the browser's / desktop app's IndexedDB, SQLite on the
  phone. The first notebook, "My notes", is the storage the app always had (nothing moved); every other notebook has
  its own databases (`notit-nb-<id>`). Settings → Danger zone → "Where your notes are stored" shows the open
  notebook's location (desktop: the app's data folder with "Show in Finder / Explorer"), only for developers.
- **Per notebook:** notes, whether it syncs, the primary space, the sidebar's tree, the copy kept before an update.
  **Per device:** the list of notebooks, the sync key and server, the theme, the sidebar width, backup on/off and the
  backup folder.
- **Web app warning** – the web app (not the desktop or phone app) says calmly in Settings, and once in the sidebar
  until dismissed: "Your notes are only stored in this browser. Clearing browser data – or, in Safari, not opening
  Notit for 7 days – deletes them. Turn on sync or make backups."

## Sync

Optional: the app works fully without it. Everything is encrypted on the device before it leaves; the server can't
read notes, notebook names or pictures.

- **Sync key** – 24 words, the only thing a device needs: no account, email or password. One per device, in
  **Settings → Sync account → Turn on sync**: first the server – "Official Notit server (1 GB free)" or "My own server…"
  with its address – then **Create sync key** (on the first device: the 24 words, numbered, with Copy and a QR
  code; "Save these 24 words. They are the only way to your synced notes on a new device – nobody can reset them.";
  Continue only after ticking "I saved my sync key") or **I have a sync key** (the words from another device; any
  case, spaces, line breaks or numbering, the first four letters of each word are enough; a wrong word or count is
  said under the field). Scanning a QR code is not built yet; on the phone the key is typed.
- **When on**, Settings shows the server, the space used ("312 MB of 1 GB used"), the notebook list with a sync
  switch per notebook, **Show sync key** (after a question – whoever sees the words can read the notes), **Turn off sync on
  this device** (every notebook stays here; the server and other devices keep their copy) and **Delete everything
  on the server** (every synced notebook and image of the key, for good, after typing "delete"; the notes on the
  devices stay, sync turns off here).
- **Per notebook** – a notebook syncs on all devices or none. Its switch in Settings → Notebooks puts it on the
  server; switching it off asks first ("Stop syncing “Work”? It is removed from the sync server. This device and
  your other devices keep their copy, but those copies stop syncing.") and removes it from the server – every
  device keeps its copy, "Only on this device", without an error. Switching it on again uploads it as a new server
  notebook. A notebook syncs while it is open in a window.
- **States in the list** – the open notebook: Synced, Syncing…, Offline (with the plain message when something
  fails, e.g. "Your 1 GB on this sync server is full. …"); another that syncs: Syncs when open; one that doesn't:
  Only on this device. The server's notebooks that aren't on this device follow, greyed, "Not on this device", with
  **Download** (progress shown; it stays in Settings, ready to open) and **Delete from the server** (asked first;
  other devices keep their copy, which stops syncing).
- **From sync** – also **New notebook… → From sync** lists the key's notebooks that aren't on this device; picking one
  downloads it ("Downloading “Work”… 40 %") and opens it, syncing from then on. A name a notebook here that doesn't
  sync already uses gets the next free number, on this device only ("Work 2"); it goes back to the server's name
  once that is free here. With sync off, it says in one line how to turn it on.
- **Names are unique in the sync account** – compared without outer spaces and in any case; no merging of
  notebooks. Turning sync on for a notebook whose name the account has already gives it the next free name, here
  and on all devices ("My notes" → "My notes 2"), and says so under the list: "“My notes” is called “My notes 2” now
  – that name was already taken in your sync account." Renaming a synced notebook to a name another notebook of the
  account has (synced or only on the server) is refused in the dialog: "There’s already a notebook called “X”."
  Notebooks that don't sync follow the same rule against the other notebooks of the device (it always did). When
  the account has a name twice anyway (two devices turned sync on at once), every device that sees it renames the
  later ones the same way – the first made keeps its name, the later get the next free one – so all agree at once.
  A synced notebook's name here is the server's name.
- **Each button does one thing** – the switch is the server (on: on the server, syncing on all devices; off: removed
  from the server, every device keeps its copy); the trash is this device. Deleting a notebook deletes only the copy
  here, after one plain question and a backup (never the last notebook). A synced one stays on the server and on the
  other devices – the question says so – and shows here as "Not on this device", with Download and Delete from the
  server. On such a row the server is the only place it is left, so its trash deletes it from the server.
- **Rename a synced notebook** – renames it on all devices, without a question (a name the account has is refused,
  see above). When the server can't be reached, the new name stays here and goes to the server when sync next
  connects; no error shows for that (a clash found then is fixed like any other).
- **State** – the switcher shows the open notebook's state next to its name and a small cloud on each notebook that
  syncs; when storage is full or something fails, the plain message shows under the switcher too.

## Spaces and pages

- **Space** – a workspace. Each space *is* a root page (the space's name is the root page's title).
- **Primary space** – one space is marked with a ★ in the space switcher; it is the one that opens when the app
  starts (and where "Go to my notes" leads). Tapping another space's star moves it there – without switching to
  that space; there is always exactly one. It syncs across your devices (the latest star wins). Until a star is
  given, the first space is the primary one; trashing the primary space hands the star back to the one starred
  before it (or the first), restoring it brings it back.
- **Page** – a list of blocks. A **sub-page is a block** inside its parent page; nothing exists loose.
- **Organising pages** – pages form a tree, shown in the sidebar. Drag a page onto another and it becomes that
  page's last sub-page (the target unfolds); drag it between two rows and it moves there – among its siblings or out
  to a higher level (where several levels end, the pointer's indent picks the level). On a phone: long-press a page
  in the sidebar, then drag. Keys on a focused page: ⌘/Ctrl+Shift (or Alt+Shift) + ↑ / ↓ moves it among its
  siblings, + → into the page above it, + ← out one level. Resting over a folded page unfolds it, the list scrolls
  at its edges, Esc cancels. A page can't go into itself or its own sub-pages, and the space's root page stays put.
  Moving a page moves its sub-page block into the new parent (the other blocks keep their order); one undo step.
  In the editor, drag a block by its handle onto the middle of a sub-page block and it moves into that page (a
  dragged sub-page becomes its sub-page; several blocks or a selection move together, like Move to…); the upper and
  lower edge of the sub-page block still just reorder. On a wide screen the sidebar's pages take the drop too. A toast
  says where it went; one undo step. The block menu's Move to… still moves pages and blocks to any page, also in
  another space.
  On a wide screen, a page dragged out of the sidebar tree and over the open page is not moved: a line between
  the blocks and a hint ("Link to … here · the page isn't moved") show where a link to it goes, and the drop inserts
  a new text block holding just that page link (the same link `@` makes, in its space's colour). The spot is always
  between blocks – dropping over a block's text puts the link above or below it, whichever half the pointer is in.
  The page itself may be dropped too (a link to itself); back over the tree the drag moves the page as usual. Esc
  cancels; one undo step. Not on a phone, where the sidebar is a drawer over the page.
- **Sidebar width** – on a wide screen, drag the sidebar's right edge to make it wider or narrower (focused edge:
  ← / →, Shift for bigger steps, Home / End); double-click the edge for the default width. The width is kept per
  device (local store, not synced) and survives a restart. It stays between a minimum where the tree, the space
  switcher and the bottom rows still fit and a maximum; a narrower window shrinks it so the page always keeps its
  room, and the chosen width comes back when the window is wide again. The phone drawer is unchanged.

## Blocks

Text, H1–H3, bulleted/numbered lists, checkbox, **to-do**, quote, code, divider, image (drag the right edge to
resize), table, sub-page. Blocks can be indented (Tab / Shift+Tab, or the mobile toolbar). Move up / down (block
menu, ⌘/Ctrl+Shift or Alt+Shift + ↑/↓) takes a block's indented blocks along and steps past the neighbouring block
together with its own indented blocks – never between a block and its children.

An **image** keeps its original quality: the file you pick is kept exactly as it is (same format, no shrinking),
next to the notes rather than inside them, and goes along with backups and sync. One image can be at most 50 MB –
a bigger one isn't added and the editor says so. While an image's file hasn't reached a device yet (it comes with
sync), the block shows "Image not on this device yet" in its place. Image files are never deleted by the app, also
not with "Delete forever".

A code block can have a **language** – Plain text, HTML, CSS, JavaScript, TypeScript, XML, Java or SQL – picked from the
label in its top-right corner (desktop: on hover or while editing; phone: while editing, faint otherwise), from the
block menu (Language…) or by typing ```` ```ts ````. Its code is then syntax-highlighted (light and dark colours). No
auto-detection; copy and paste keep the language as a Markdown fence (```` ```ts ````) or `class="language-ts"`.

## Tables

- `/table` inserts 3×3 with a header row. Cells hold inline Markdown (Shift+Enter for a line break).
- Tab / Shift+Tab move between cells (Tab in the last cell adds a row), Enter goes to the cell below (from the last
  row: to the block below), arrows at the text edge cross cells.
- Desktop: hover for ＋ row / column and a toolbar (header row, delete row / column); phone: long-press a cell or the
  three dots in the toolbar. Wide tables scroll sideways.
- Pasted Markdown / HTML tables (Jira, Confluence, Claude, Google Docs) become table blocks; copying a table block
  gives a Markdown table, an HTML table, and the exact cells for pasting back into the app.

## To-dos

- A **to-do** (round, in the space's colour) – unlike a plain **checkbox**, which stays on its page – also appears in
  the global **To-dos** view (sidebar), grouped by space and page. Completed ones are hidden by default (toggle
  "Show completed").
- A to-do can have a **due date** (block menu → Due date…, the calendar button a to-do shows while it is edited, or
  the date / calendar button in To-dos). It is shown after its text as "Today", "Tomorrow", "Mon 8 Dec" or "3 Dec" –
  in the space's colour when due today, red when overdue, grey otherwise. Stored as a plain `YYYY-MM-DD` date
  (`due` cell, no time zone).
- To-dos lists open ones by due date (overdue, today, later, then undated) and pages with the most urgent to-do
  first.
- Copying a to-do gives `- [ ] text (due 2026-12-08)` for other apps. Pasting that text gives a **checkbox** with the
  `(due …)` kept in its text (`- [ ]` is always a checkbox); copy and paste inside the app keeps the to-do and its due
  date. New to-dos come from `() ` or /todo.

## Formatting

- Block text and table cells store inline Markdown: `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, links and
  **highlight** `==text==` (soft yellow; `<mark>` in copied HTML, and pasted `<mark>` / Google Docs highlight colours
  become `==…==`).
- Selecting text shows a small toolbar above it on web/desktop (Bold, Italic, Strikethrough, Code, Highlight,
  Link…) – after the mouse is released, never mid-drag; Esc closes it. On a phone the same buttons appear in the
  keyboard toolbar while text is selected.
- Keys: ⌘/Ctrl+B · I · E · Shift+X · Shift+H.
- A button or key turns the format off when the selection already has it (also for part of a formatted run, which
  is split); each change is one undo step.
- Pure logic in `src/lib/inlineFormat.ts` (`npm run test:markdown`).

## Links

- ⌘/Ctrl+K (phone: the link button in the toolbar, or block menu → Link…) links the selected text, or inserts a
  link: paste a URL or search pages in the dropdown under the block (the `[[` / `@` picker with a field on top; Esc
  puts the selection back).
- Pasting a URL over selected text links it; bare `https://…` / `www.…` addresses show as links without changing
  the text.

### Page links

- Type `[[` or `@` to pick any page in any space (arrows / Enter / Esc, or tap).
- Linking only points at pages that exist: `[[`, `@` and ⌘/Ctrl+K have no "New page …" row. `[[` and `@` stay
  closed while no page matches (then the typed text stays text); ⌘/Ctrl+K still offers a typed web address. New
  pages come from /page, the sidebar or Move to… → "New sub-page here".
- Each page in these pickers (and in Move to…) shows its path – space / parent pages – in the colour of its space,
  with the page icon: the same text colour as a link to it.
- Stored as `[Title](page:<pageId>)` (kept in copy, export and backups); a link never owns its page – only a
  sub-page block does.
- A link shows the page's current title with a small page icon, in the colour of the space the page lives in (text,
  underline, icon – also for pages in the same space; it follows moves and colour changes), so a link into another
  space shows where it goes. Web links keep the normal link colour. Struck through and grey when the page is in the
  Trash, "Deleted page" once it's gone. Sub-page blocks stay neutral (they are the page itself, always in this space).
- Space colours too faint to read as text get a text variant (darker in light theme, lighter in dark; ≥4.5:1 on the
  page, table header, highlight, hover and selection backgrounds) in `src/ui/spaceColors.ts`; dots and to-dos keep the fill
  colour (`npm run test:linkcolors`).
- The bottom of a page lists the live pages **linked from** it (backlinks), each in its space's colour.
- Parsing lives in `src/lib/links.ts` (`npm run test:links`).

## Backups

- Settings → Backups: export/import (merge or replace) and an automatic daily backup into a folder (iOS: Files app →
  Notit → Backups, on by default; desktop/Chromium: switch it on, then choose a folder). The setting reads "Back
  up automatically every morning (keeps all backups)".
- Backup file names carry the notebook's name (`notit-<notebook>-auto-<date>-<time>.zip`, e.g.
  `notit-My-notes-auto-…`). The daily backup and "Back up now" save every notebook of the device, one file each
  (another notebook without blocks, or one that can't be read, is left out); Export and Import are for the open
  notebook. Backup on/off and the folder are per device.
- Automatic backups are never deleted by the app: one file per day and notebook, all kept.
  Clearing out old ones is up to the user (see [hard-truths.md](hard-truths.md)).
- The first backup of a day is made at the first check on a new calendar day (local time, from midnight): a few
  seconds after start, whenever the window or tab is shown again and once an hour, so an app left open for days
  still backs up once a day.
- Before a new app version first starts, the app backs up the notes as they were – always, no setting. Into the
  backup folder when there is one (`notit-<notebook>-before-<version>-<date>-<time>.zip`; iOS always), otherwise
  (desktop/browser without a folder, or the browser hasn't given its OK yet) as a copy in the app's own storage:
  only the newest such copy is kept, and Settings → Backups shows "Restore the copy from before the update…"
  (opens the normal Merge / Replace choice) while there is one. A first install makes none.
- "Backup due" (Settings row in the sidebar) only shows while daily backups are switched on.
- Each notebook makes this copy the first time it is opened in the new version (the others aren't touched until
  then); the copy kept in the app is per notebook.
- A backup is a `.zip` holding one `notit-backup.json` (the same JSON format as before); older plain `.json`
  backups still import.
- A backup carries the image files the notes use (the original bytes), and importing it brings them back – only
  those on the device when the backup was made (one that hasn't synced here yet can't be in it).

## Trash

Deleting a block, sub-page or space moves it to the Trash; restoring brings it back in place with everything
inside.

## Feedback

- A form for [GitHub Issues](https://github.com/maxaussprung/blau-notes/issues) in a dialog over the open page, like
  Keyboard shortcuts: Feedback in the sidebar (its row shows the key), ⌘/Ctrl+Shift+I from anywhere (again to
  close), or Send Feedback… in the desktop menu on macOS / Linux. Only one of the two dialogs is open at a time.
- Pick bug, feature, accessibility or question; it opens the matching issue form (`.github/ISSUE_TEMPLATE/`)
  prefilled in the browser. Nothing is stored in the app.
- "Include app info" (on for bugs) attaches a technical snapshot – version, platform, window, theme, screen type,
  data counts, sync on/off and the last few errors, plus the open page's block structure without text.
- "Include this page's content" (always opt-in) attaches the page open underneath the dialog as Markdown.
- The form previews exactly what is sent (`src/lib/appInfo.ts`).
- Feedback that older versions kept in the app is listed under "Earlier feedback" in the dialog (open it on GitHub
  or remove it); the section only appears while there is some.
