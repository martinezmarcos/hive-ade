# Hive

A desktop app that runs coding agents in terminals, grouped by project and worktree. Electron,
React, TypeScript, Tailwind 4, xterm.js. The plan is in `docs/PLAN.md`.

## Ownership

| Path | Owner |
|---|---|
| `src/renderer/**` | Front (Astra; Claude when it has no quota) |
| `src/main/**`, `src/preload/**`, `src/shared/**`, `e2e/**`, build config | Back (Claude) |

Stay in your own area. If the front needs something the contract lacks, do not work around it or
change `src/shared`: write the request in `docs/front-notes.md` and build against what exists.

## The contract

- `src/shared/contract/api.ts` is the only way the renderer reaches the system. Import `hive` from
  `src/renderer/src/api.ts`; never touch `window.hiveBridge`, Node or Electron in the renderer.
- Calls reject with `HiveError`. Branch on `code`, show `message`.
- State comes from a first fetch plus the matching `*.changed` event. Subscribe before fetching.
- Shortcuts go through `matchKey` and `KEYBINDINGS`. No hard-coded key checks.
- Colors, fonts, opacity and sizes come from `Settings`, as CSS variables.

## Commands

- `npm run dev:web` serves the renderer on the fake backend at http://127.0.0.1:5199
- `npm run dev` runs the Electron app
- `npm run check` runs types, tests and build. It must pass before work is handed over.
- `npm run e2e` builds Hive and drives the real app in a window, with its own home and data.
  `HIVE_APP=dist/linux-unpacked/hive-ade npx vitest run --config vitest.e2e.config.ts` does it with the package.
- Pushing a branch named `perf/…` measures it on Windows against `main` (`.github/workflows/perf.yml`).
- `npm run package` leaves an AppImage and a pacman package in `dist/`
- `npm run package:win`, on Windows, leaves an installer there. CI tests it on Windows on every pull request.

## Style

UI text is in English and lives in the components. Comments explain why, not what. Test behaviour
that can break, not markup.
