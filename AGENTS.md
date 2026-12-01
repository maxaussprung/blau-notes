This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Tools (Node, Rust) are pinned in `mise.toml`; set up with `mise trust && mise install && mise run install`. Prefer `mise run <task>` (`mise tasks` lists them); run other tools inside the environment with `mise exec -- <cmd>` (e.g. `mise exec -- cargo check` in `src-tauri/`).

```bash
mise run web                # start the dev server (web)
mise run desktop            # Tauri desktop window (needs `mise run web` running)
mise run lint               # expo lint
mise run typecheck          # tsc --noEmit
mise run check              # lint + typecheck
mise run doctor             # expo-doctor: diagnose dependency and config issues
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## This project

This is **Blau Notes** (formerly Simple Notes): small and colourful like the Blaumeise – only the necessary features,
with a playful touch. Read `README.md` first (concepts, architecture). Old-name identifiers (storage, bundle ids,
backup magic) are kept on purpose – don't rename them. Key invariants:

- Nothing exists loose: every block belongs to a page; every non-root page is owned by exactly one `page` block; a space is its root page.
- All data goes through `src/data/model.ts` on the single TinyBase MergeableStore (sync-ready). Don't add a second source of truth.
- Deletions from the UI go to the Trash (`trashedAt`), never hard-delete except "Delete forever".
- Must work on phone (narrow, touch, no hover) and desktop (wide, keyboard, hover). Verify both with `mise run web`.
- In-app feedback goes to GitHub Issues (the app only opens a prefilled issue form from `.github/ISSUE_TEMPLATE/`; nothing is stored). Treat those issues as feature requests.
