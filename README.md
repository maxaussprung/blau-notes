<img src="assets/icon.png" alt="Notit icon: a blue tit sitting on a note card" width="96" height="96" align="right">

# Notit

A minimal, block-based notes app (Notion-style) for mobile and desktop, built with Expo / React Native.
Notit = Note + tit, after the blue tit: small and colourful. Only the features you need – and a little playful.
Offline-first, with optional self-hosted sync and a native desktop app.

## Features

- **Profiles** – like Chrome profiles: separate sets of spaces on one desktop (e.g. personal and work), each in its
  own window with its own sync, managed in Settings → Profile.
- **Spaces, pages and blocks** – text, headings, lists, quotes, code, images, tables and sub-pages; Markdown
  shortcuts and a `/` menu.
- **To-dos** with due dates, collected in one To-dos view across all spaces.
- **Links** to the web and between pages (`[[` or `@`), with backlinks.
- **Paste from anywhere** – Markdown and rich text (Jira, Confluence, Google Docs, Claude) become blocks.
- **Safe by default** – deleting goes to the Trash; export, import and daily backups.
- **Phone and desktop** – touch on the phone, keyboard and hover on the desktop.
- **Sync, if you want it** – end-to-end encrypted with a 24-word sync key (no account), one key per profile,
  through the official server or your own.

## Get it

Desktop installers for macOS, Windows and Linux are on
[GitHub Releases](https://github.com/maxaussprung/blau-notes/releases); the app updates itself. The builds aren't
code-signed yet, so macOS asks once on first launch – right-click → Open. Coming from Blau Notes / Simple Notes: the
first start of Notit is empty – turn on sync again or import a backup
([docs/desktop.md](docs/desktop.md#updating-from-a-version-before-the-rename)).

There is no App Store or Play Store release yet. On a phone, open the web app that your own sync server serves
([docs/deploy.md](docs/deploy.md)), or build the iOS / Android app from source ([docs/development.md](docs/development.md)).

## Development

Install [mise](https://mise.jdx.dev), then:

```bash
mise trust && mise install && mise run install   # Node + Rust, npm dependencies
mise run web                                     # Expo dev server for web on :8081
mise run desktop                                 # desktop window (with `mise run web` running)
mise run check                                   # lint + typecheck + unused code (knip)
```

More in [docs/development.md](docs/development.md).

## Documentation

- [docs/concepts.md](docs/concepts.md) – profiles, spaces, pages, blocks, tables, to-dos, formatting, links, backups, Trash
  and feedback in detail.
- [docs/shortcuts.md](docs/shortcuts.md) – editor shortcuts and Markdown.
- [docs/development.md](docs/development.md) – dev setup, commands and tests (unit checks and Playwright e2e).
- [docs/desktop.md](docs/desktop.md) – the Tauri desktop app: menu, prerequisites, releasing, updates and the
  signing key, identifiers and where the notes are kept.
- [docs/architecture.md](docs/architecture.md) – code layout, data store, sync, known limits and roadmap hooks.
- [docs/deploy.md](docs/deploy.md) – running your own sync server with Docker + Caddy.
- [docs/hard-truths.md](docs/hard-truths.md) – what is parked, what is not tested and what the project knowingly
  lives with.

## License

Copyright (c) 2026 Maximilian Aussprung

Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later).
You may use, modify and share this software – also commercially – but if you distribute a
modified version **or run it as a network service** (e.g. a hosted notes or sync server), you must
make your complete source code available under the same license.

The app's icons are [Lucide](https://lucide.dev) icons (ISC license, see
[src/ui/LICENSE-lucide.txt](src/ui/LICENSE-lucide.txt)), drawn as SVG through `src/ui/icons.tsx`.

Code blocks are highlighted with [Prism](https://prismjs.com) (MIT license, © Lea Verou; the licence ships with the
`prismjs` package).

Sync encryption uses [@noble/ciphers](https://github.com/paulmillr/noble-ciphers),
[@noble/hashes](https://github.com/paulmillr/noble-hashes) and [@scure/bip39](https://github.com/paulmillr/scure-bip39)
(MIT license, © Paul Miller and contributors; the licences ship with the packages); its QR code is drawn with
[qr](https://github.com/paulmillr/qr) (MIT license, © Paul Miller). The 24 words of a sync key come
from the English word list of [BIP 39](https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki) (MIT license,
© Marek Palatinus, Pavol Rusnak, Aaron Voisine, Sean Bowe), included in `@scure/bip39`.
