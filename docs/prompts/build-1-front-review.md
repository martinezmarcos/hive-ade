# Build 1, front: review

The logic is good: layout tree, snapshot and `seq` handling, the attach/detach queue and shortcuts all
held up in the real Electron app. Keep it. The look does not match the brief yet. Compare
`/tmp/claude-1000/s/776438869258/scratchpad/dark.png`, `split.png` and `small.png` (same folder, taken in Electron over a flat blue
backdrop) with `/tmp/claude-1000/s/776438869258/scratchpad/repos/monocode/docs/screenshot.jpg` and
`/tmp/claude-1000/s/776438869258/scratchpad/repos/orca/docs/assets/readme-hero.jpg`.

## Must fix

1. **The glass is not visible.** `--surface-alpha` is `0.7 + 0.3 * surfaceOpacity`, so the default 0.8
   paints at 0.94 and the slider barely works. Use `surfaceOpacity` and `panelOpacity` directly. Shell and
   card must not stack opaque layers (pane, terminal, header and sidebar backgrounds should be
   transparent or a faint tint). At the defaults the wallpaper's colour must clearly come through both
   the shell and the card, with readable text. Check it over a bright, a dark and a busy image.
2. **Terminal scrollbars** show a wide track with arrow buttons. Make them thin overlays that appear on
   hover or scroll, with no track or arrows, and do the same for every other scroll area.
3. **Too much chrome.** Above a terminal there are a title bar, a breadcrumb, a large title, a tab strip
   and a pane header, plus a pane footer below. Remove the breadcrumb and title block and the pane
   footer. Put the tab strip in the title bar row, as MonoCode and Orca do, with the new-terminal
   button and its agent menu right after the last tab. Keep the empty part of that row draggable. Show
   a pane header only when the tab has more than one pane, and keep it slim. Drop the "Workspace" label.
4. **Tabs** need a close button (on hover and on the active tab), middle-click to close, and the agent's
   state. Double-click renames.
5. **Agent identity.** Every agent has the same generic icon. Give Claude, Codex, Antigravity and
   OpenCode their own recognisable monochrome or brand-coloured mark, as inline SVG, in the sidebar, tabs
   and menus. MonoCode has these in `src/assets/providers`; note any you copy in `docs/front-notes.md`.
6. **Sidebar weight.** Project rows look like boxed buttons and the active worktree has a strong blue
   outline. Follow Orca: plain project rows, hover-only actions, one soft rounded fill for the active
   worktree. A working agent needs a quiet animated indicator (still with reduced motion); needs-input
   must stand out from done. Show how long ago the state changed, from `agent.since`. Put add-project
   in the Projects heading too.
7. **`screenReaderMode: true` on every terminal** builds a DOM copy of the screen and is expensive with many
   busy agents. Turn it off.
8. **Find in terminal** closes after each match. Make it a small bar inside the pane with next, previous,
   a "no results" state and Escape to close.

## Also

- `tab.nextTerminal` and `tab.previousTerminal` should only visit tabs whose active pane is a terminal.
- "Available in Build 2" is an internal term. Say "Coming soon".
- Dialogs dim the whole window heavily. Use a lighter scrim and the glass surface with `--blur`.

Same limits as the first brief. Run `npm run check`, look at the result at both sizes in dark, light and
solid, update `docs/front-notes.md`, and finish with a short report.
