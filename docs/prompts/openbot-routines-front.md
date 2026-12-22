# Front: know which message was sent, and routines in the chat

Read `OpenBotMessage` (`error`, `deliveryId`, `run`) and `OpenBotDelivery` in `src/shared/contract/models.ts`, and `openbot.send`,
`delivery`, `runRoutine` and `setRoutineActive` in `api.ts`. The fake backend has: Ada, busy, with a routine that runs, an older
run, a failed run on its own line and a message that failed; Leo, free, with a routine to run and pause; Sol and Mia, with routines
but not reachable. Only `src/renderer/**` and `docs/front-notes.md`. No new dependencies. Do not commit.

## 1. The message that was sent

- `send` gives a delivery id. The pending bubble gives way to the message with that `deliveryId`, and to nothing else. Two equal
  messages in a row must not be confused. Only when `send` gave null, keep the old guess by time and known ids.
- Until its message is in the chat, ask `delivery` every 2 seconds while the window is visible: `queued` "Waits for it to finish", `running` "Sent",
  `failed` says why and puts the text back in the composer if it is empty, `stopped` "Not sent: it was stopped in OpenBot". `not-found` right after
  sending is normal. Stop asking when the agent changes, when it ends, and after 20 seconds without an answer that is not `not-found`. A queued message stays for as long as it waits.
- A failed message in the chat shows its `error` when there is one.

## 2. Routines in the chat

- A message with `run` shows how that run is, under its text: state mark and "Running for 4:03", "Succeeded in 22 min", "Failed" with the `error`,
  "Needs attention", "Queued", "Interrupted", "Cancelled". The instruction of a routine is often long and is the same each time: fold
  it to its first lines, with a way to see it whole.
- A `note` with `run` has no text: one quiet line with the clock, `run.routine` and the same state.
- The agent's routines go under the chat header, folded into one line by default ("2 routines · next in 5 h"), and nothing when it has none. Open, each one has name, schedule,
  next run and last run, with "Run now" and "Pause" or "Resume".

## 3. The same actions in Automations

The OpenBot routines list gets the same two actions, from one shared component. Remove "read-only" from the front notes.

- Only for a `reachable` agent. Otherwise no dead buttons: one quiet line that opens the existing guide.
- "Run now" is off while the last run is queued, running or needs attention. While a call is under way its button is off, so a double click
  sends once. A failure shows its message beside that routine.
- Running spends the user's tokens and can act for them, so "Run now" asks once in place ("Run it now?" with Run and Cancel), not in a dialog. Pausing does not ask.
- State comes from `openbot.changed`. Do not guess it.

Both themes, 390 to 1600 px, keyboard, focus kept on live updates, reduced motion. Do not redraw the whole chat every second: `Message` is memoized for that.
Controls and tokens Flow already has. Rules in pure functions with tests (which message is the pending one, what a run says, when a routine can run).
`openbotChat.test.ts` does not typecheck until its messages have the new fields. Update the front notes. Done when `npm run typecheck` and the
renderer tests pass. Report decisions and what you could not verify.
