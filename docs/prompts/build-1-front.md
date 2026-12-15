# Build 1, front: glass shell, sidebar, tabs and terminals

You own the front end of Hive. Read `AGENTS.md`, `docs/PLAN.md` and all of `src/shared/contract`
first. Edit only `src/renderer/**` and `docs/front-notes.md`. The back end is being built in
parallel behind the same contract, so work on the fake backend (`npm run dev:web`).

References, read-only, both MIT:
- Structure and behaviour, Orca: `/tmp/claude-1000/s/776438869258/scratchpad/repos/orca` (see `docs/assets/readme-hero.jpg`)
- Visual design, MonoCode: `/tmp/claude-1000/s/776438869258/scratchpad/repos/monocode` (see `docs/screenshot.jpg`, and the
  `layout-inset`, `sidebar-glass` and `GlassBackdrop` parts of `src/styles/index.css` and `src/shared/ui`)

If you adapt a file from either, say which in `docs/front-notes.md` so it can be added to NOTICE.

## What the user wants

Orca's way of working with MonoCode's look: projects on the left exactly like Orca, one or more
terminals inside each, and a calm, dark, "liquid glass" surface. It must feel like a finished
desktop tool. No landing-page styling, gradients for decoration, glow or emoji.

## Build this

1. **Design tokens.** CSS variables derived from `Settings.appearance` and `Settings.terminal`,
   updated live on `settings.changed`. Dark and light. An outer translucent shell holds a rounded
   inner card, as in MonoCode's inset layout. `material: solid`, `reduceEffects` and
   `prefers-reduced-motion` must all give a good-looking opaque or still version. The window itself is
   transparent and the compositor blurs behind it, so shell and card use alpha backgrounds. Use
   `backdrop-filter` only for popovers and dialogs. Text must stay readable over a bright wallpaper.
2. **Frame.** Frameless window with a drag region, window buttons on Linux and Windows
   (`hive.system.window`), room for the traffic lights on macOS. Left sidebar, centre, right sidebar,
   status bar. Both sidebars resize and collapse. State persists through `hive.ui`.
3. **Left sidebar.** Projects, then worktrees, then their agents with a state indicator, as in Orca.
   Add a folder, collapse, reorder by drag, rename, set colour, remove. Create a worktree and remove
   one (handle the `dirty` error by asking before forcing). Show branch and +/- counts.
4. **Tabs and panes.** One tab strip per worktree, from `WorktreeLayout`. New shell or agent, close,
   reopen, rename, pin, reorder by drag, recent-tab switching. Split right and down, resize by drag,
   focus, expand, equalize. Removing a pane collapses its split. Save layouts (debounced) and drop panes
   whose terminal no longer exists. Keep this tree logic in pure functions with unit tests.
5. **Terminal pane.** xterm.js with the fit and WebGL addons and a DOM fallback when WebGL fails or the
   context is lost. Attach: write the snapshot, then only events with a higher `seq`, with no gap or
   duplicate between the two, and `ack` after xterm parses each chunk. Detach when unmounted. Switching
   tabs must not lose output. Show exited terminals clearly. Copy, paste, select all, clear.
6. **Shortcuts.** Every `global`, `tabs` and `terminal` action that has a surface in this build, through
   one `matchKey` handler that also sees keys typed in xterm. Ctrl+C without a selection must
   interrupt. Tooltips show the current chord from `formatChord`.
7. **Placeholders.** The right sidebar has its three view buttons and an honest empty state (build 2).
   The status bar leaves room for usage (build 3). Do not build those features now.

Also needed: empty states (no projects, no tabs), loading and error states, useful messages from
`HiveError`, keyboard access with visible focus, accessible names, and long names that truncate with a
tooltip. The window goes down to 760x480.

## Limits

- Dependencies are in `src/renderer` only if already installed. If you really need another, list it
  with the reason in `docs/front-notes.md`. Fonts fall back to system ones for now.
- Do not edit `src/shared`, `src/main`, `src/preload` or build config, and do not run git commands that
  change state. Claude reviews and commits.
- Small components and one store per concern. No file that does everything.

## Finish

Run `npm run check` until it passes. Look at the UI in a headless browser at 1440x900 and 760x480, in
dark, light and solid, if the sandbox lets you, and fix what looks wrong. End with a short report: what
works, what does not, what you could not verify, and contract requests.
