# Front: reopen what was closed

You own the front end of Hive. Read `AGENTS.md` and `src/renderer/src/state/layout.ts` before writing. Edit only
`src/renderer/**`. This is a small change: keep the diff small, and change nothing about how things look.

The contract has two new things, documented in `src/shared/contract/api.ts`:

- `hive.terminals.close(id, { keep: true })` closes a terminal so that it can come back.
- `hive.terminals.reopen(id)` brings it back under the same id, with its process if that still runs, and else
  with its old screen or conversation. It rejects with `not-found` when there is nothing left, as after a restart.

## Do this

1. `closePanes` closes with `keep` when the whole tab goes, because only whole tabs are remembered for Reopen.
   Closing one pane of a split, and `restartAgent`, go on ending the process.
2. `reopen` brings each terminal of the tab back with `hive.terminals.reopen`. On `not-found` it creates a new one,
   as it does today, with the old title. Any other error is an error.
3. If a later pane fails, put the tab back in the list of closed ones and leave nothing half open: what was
   brought back is closed again with `keep`, what was created is really closed.
4. `clean` drops panes whose terminal is not in `data().terminals`. Make sure a reopened terminal is in there
   before its pane can be dropped, whatever order the event and the reply come in.
5. Test 1 to 3 with the fake backend or a small stand-in for `hive`, next to the other state tests.

## Limits

No new dependencies. Do not edit `src/shared`, `src/main`, `src/pty-host` or docs. Do not run git commands that
change state. Run `npm run check` until it passes. End with a short report: what you changed and what you could
not verify.
