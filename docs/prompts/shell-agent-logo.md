# Front: the logo of the agent typed into a shell

`TerminalInfo.shellAgent` is new: the agent the user typed into a plain shell (`claude`, `codex`…), while it
runs. `terminal.changed` brings it about half a second after Enter, and null when the agent ends.

- Wherever a terminal shows its mark, use `agent?.id ?? shellAgent`: the tab (Tabs), the pane heading (Pane),
  the sidebar (Projects) and the palette (Palette). One small helper, not four copies. With neither, the shell
  icon stays.
- Only the mark changes. Such a terminal has no agent state, so dots, times and restart actions stay those
  of a shell. Where a title or label says "Shell", name the agent when there is one.
- `layout.test.ts` builds `TerminalInfo`: add `shellAgent: null`. Test the helper.

Only `src/renderer/**` and `docs/front-notes.md`. Do not commit. Done when typecheck and renderer tests pass.
