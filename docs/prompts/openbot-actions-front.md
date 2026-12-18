# Front: answer and send work to OpenBot, its spend in Stats, and a glass update button

Read `OpenBotRequest`, `reachable` and `requests` in `src/shared/contract/models.ts`, and `answer`, `decide`
and `send` in `api.ts`. `SpendRow`, `SpendSession`, `ActivityRow` and `PullRequestStat` gained `openbot`.
The fake backend has a question with three parts, an approval, one that only OpenBot can take, and an agent
free to receive work. Only `src/renderer/**` and `docs/front-notes.md`. No new dependencies. Do not commit.
Some renderer tests do not typecheck until they have the new fields.

## 1. Answer, in Flow

Where the main tile and "Needs you" say "Answer in OpenBot" today, show `requests` when `reachable`:

- `question`: every question of the request, then one "Send answer" button, enabled once all have an answer.
  One choice, several choices, or typed text when `options` is null. With a single question of one choice,
  choosing it sends it, as Hive's own questions do.
- `approval`: "Allow" and "Decline", with everything in the request on screen: the whole command in mono,
  wrapped and never cut (scroll inside the block when long), folder, reason, paths to read and write, network.
  Nothing of it behind a tooltip or "more". "Allow" never has the focus by itself, no key accepts it but
  Enter or Space on the focused button, and it ignores presses in the first 600 ms after the request appears
  or changes, so a click meant for something else cannot allow it. Every approval is its own decision: no
  "allow all", nothing remembered.
- `elsewhere`: "Answer in OpenBot", as now.
- While it is sent, the controls wait. `conflict` means it was already answered: show the message and let the
  state bring what is true now. What was typed survives live updates, and goes when its request id goes.
- Waiting but not `reachable`: "Answer in OpenBot", and under it one quiet line: "To answer here, turn on Local
  scripts for this agent in OpenBot, under Permissions. Any program on this computer can then message it too."

## 2. Send work

- In the main tile of a `reachable` agent, a message box: "Message Ada". Enter sends, Shift+Enter makes a
  line. While it works say that the message waits for it to finish. Keep the text if it fails.
- In Inbox, on an open item, and in the tile of a Hive worktree in Flow: "Send to OpenBot". It opens a small
  dialog with the reachable agents and an editable text, filled with the title and the link of the item, or
  the folder and the branch of the worktree. Not the body or comments of the item: others wrote those, and the
  user has to see all that is sent. The action is not there when no agent is reachable.
- Say that it was sent, with a way to see that agent in Flow.

## 3. Stats

- A "Source" filter: All, Hive and others, OpenBot. Only when some row has `openbot`. It applies to spend,
  sessions, activity and pull requests, and goes in the scope line like the other filters.

## 4. The update button in the title bar

It is a solid white pill in a title bar that is glass. The user wants it to keep the gloss. Make it glass in
all its phases: a translucent veil of ink like the other controls, a hairline border, a soft highlight on the
top edge, `--ink` text, a bit stronger on hover. No `backdrop-filter`: the compositor blurs behind the window.
It must still be noticed, so keep weight and size; a small accent dot before "Update" and "Restart to update" is
fine. Contrast of 4.5:1 in both themes at the lowest surface opacity, opaque with reduced effects, and a
visible focus ring. The height of 25px stays.

Both themes, 390 to 1600 px, keyboard, focus kept on live updates, reduced motion. Texts of others are never
markup. Put rules (when an answer is complete, the guard of "Allow", the draft text, the source filter) in pure
functions with tests. Done when `npm run typecheck` and the renderer tests pass. Report decisions and what
you could not verify.
