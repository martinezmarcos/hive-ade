# Front: closed tabs survive a restart

You own the front end of Hive. Read `AGENTS.md` and `src/renderer/src/state/layout.ts` before writing. Edit only
`src/renderer/**`. Keep the diff small, and change nothing about how things look.

`WorktreeLayout` has a new optional `closed: ClosedTab[]` (`src/shared/contract/models.ts`), saved with the layout.
The main process now brings closed terminals back after a restart too, through the same `hive.terminals.reopen`.

1. The closed tabs of a worktree (`useLayouts().closed`) come from `getLayout` when its layout loads, and are saved
   with it. Closing and reopening a tab must save, also when the visible layout ends up the same, and also when
   Hive quits right after (the existing flush on `pagehide`).
2. At most 20 per worktree, the last one closed last, or the save is rejected.
3. `closed` is kept in one place in memory. Code that builds a new layout must not lose it.
4. A tab closed while the layout was loading is not lost. Reopen works on a worktree with no open tabs.
5. Test the round trip and the limit next to the tests in `layout.test.ts`.

No new dependencies. Do not edit `src/shared`, `src/main`, `src/pty-host`, `e2e` or docs. Do not run git commands
that change state. Run `npm run typecheck` and the renderer tests. End with a short report.
