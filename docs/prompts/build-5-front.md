# Build 5, front: polish before the first package

You own the front end of Hive. Read `AGENTS.md`, `docs/PLAN.md`, `docs/front-notes.md` and the renderer before
writing. Edit only `src/renderer/**` and `docs/front-notes.md`. Work on the fake backend (`npm run dev:web`).

This build adds no features. Hive gets its first installable package, so what exists has to look finished.
Find what is wrong by using the app, then fix it. A small, well-aimed diff is better than a redesign.

## Taste

The user has corrected these already. Do not bring them back.

- Clean and minimal, close to capy.ai. Transparent glass over their wallpaper. No decorative art,
  gradients, glow or emoji, no big headings, no explanations that repeat the label.
- SF Pro through `--ui-font`. Motion is quick and coordinated: `--t` and `--ease`, nothing entering from
  the bottom. The file explorer opens instantly. Project folders keep their 0.26 s unfold.
- The layout, the wordmark and the colours are approved. Keep them.

## Do this

1. **One system.** Walk through every view, panel, menu and dialog side by side. Make the same thing look the
   same everywhere: row heights, icon sizes, radii, text sizes, muted text, hover, selected, disabled and focus
   states, gaps between a heading and its list. Use the CSS variables, and delete rules nothing uses.
2. **The states nobody designs.** Loading, empty, error and very long content in each view and panel: no
   projects, no agents installed, a project that is not a Git repository, a folder that is gone, an inbox with
   nothing connected, a failed load with a way to retry, names and paths far too long, a hundred tabs, a
   thousand changed files. Nothing may jump, overlap, or leave a blank panel with no reason given.
3. **Small and large.** 760x480, 1440x900 and 2560x1440, with side panels at their smallest and widest.
   Menus stay inside the window. Text truncates and shows the rest on hover.
4. **Contrast.** Text and controls stay readable in dark glass, light glass and solid, at the lowest opacity the
   settings allow, over a bright and over a dark wallpaper. Body text at 4.5:1, icons and large text at 3:1.
5. **Keyboard.** Everything the pointer can do is reachable, with a visible focus ring for keyboard use only.
   Focus goes into dialogs and menus and returns to where it was. Icon buttons have accessible names.
6. **Speed.** The renderer is one 2.9 MB script. Load the editor and the large views when first needed, without a
   flash or a layout jump, and without delaying terminals. Report the size of the first script before and after.
   Look for components that render again on every terminal output or every refresh, and fix those.

## Limits

- No new dependencies. Do not edit `src/shared`, `src/main`, `src/preload`, `src/pty-host`, `package.json` or
  build config. Claude is changing those at the same time. If the contract lacks something, write it under
  "Contract requests" in `docs/front-notes.md`.
- Do not run git commands that change state. Claude reviews and commits.
- Test behaviour that can break, not markup.

## Finish

Run `npm run check` until it passes. Check the views again in a headless browser, if the sandbox lets you. Add a
short "Build 5" part to `docs/front-notes.md`. End with a short report: what you found and fixed, what you left
and why, what you could not verify, and contract requests.
