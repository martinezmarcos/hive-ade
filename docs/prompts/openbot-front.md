# Front: OpenBot in Flow, Automations and Settings

OpenBot is another app of the user that runs agents and routines. Hive now reads what it does, and only
looks: nothing in Hive can start, stop or answer anything there. Read `OpenBotState` and its neighbours in
`src/shared/contract/models.ts`, and `openbot` in `api.ts`. The fake backend has every state.

Only `src/renderer/**` and `docs/front-notes.md`. No new dependencies. Do not commit.

## State

- Subscribe to `openbot.changed`, then `openbot.watch()`; `unwatch()` when nothing shows it. Flow and
  Automations both use it: one shared store that counts its users, so leaving one never stops the other.
- `absent`: nothing about OpenBot is drawn anywhere. Most people do not have it.

## 1. Flow

- In the Worktrees tile, below the projects, one more group named "OpenBot" with the same graph lines. Its
  rows are agents: name, and below it the state and the task, as a worktree row shows its agent. Its own
  heading, so nobody takes it for a project.
- Rows on view: working, needs input, failed, stopped, and done in the last 24 hours. The others go behind
  the same "N quiet" button, closed at the start. The user has 20 agents and most are idle.
- `closed`: the heading says "Not running" in grey. `unreadable`: the group is one line, "Hive can't read this
  version of OpenBot", and nothing else changes.
- Choosing an agent fills the main tile: "OpenBot / <role>" where the branch goes, state and time, name, task
  (three lines at most, it is the user's own text), steps with their output as any other agent, and Next.
  Main action "Open OpenBot" (`openbot.open()`). It cannot open one agent, so do not promise that.
  "Full log" uses `openbot.log(agentId, stepId)`.
- With an agent of OpenBot chosen there is no worktree: no Changes tile, no branch, no terminal button.
- `needs-input` also counts in "Needs you", with the question, and "Answer in OpenBot" instead of options.
  Without a question text say "It needs you in OpenBot".
- Selection rules stay: the user's choice is never moved by news. What is chosen at first still prefers
  Hive's own agents; one of OpenBot only when no agent of Hive works or asks.
- Counters at the top of the tile include these agents.

## 2. Automations

- Below Hive's own automations, a section "OpenBot routines": name, agent, schedule, next run, and how the
  last run went with how long ago. The error, when it failed, in full on its own line.
- `nextRunAt` in the past means OpenBot was closed then: say "Missed", with when, not "in -2 h". Paused
  routines say "Paused". When OpenBot is closed, one line above: "OpenBot is closed. Its routines run only while
  it is open."
- `timezone` only when it is not the one of this computer.
- No controls but "Open OpenBot". With no routines, no section.

## 3. Settings and notifications

- Settings > Notifications: a toggle for `notifications.openbot`, "OpenBot agents and routines", with the note
  "OpenBot can show its own too." Only when OpenBot is on this computer.
- `openbot.reveal` comes when the user clicks one: with a `routineId`, open Automations at that routine; else
  open Flow with that agent chosen.

## Style and limits

Same tiles, veils, state colours and shapes as now. Titles, tasks, questions, errors and output are text from
others: never markup. Both themes, 390 to 1600 px, keyboard, focus kept on live updates, reduced motion,
44 px targets in Flow. Put the rules (which rows show, missed runs, first choice, counts) in pure functions with
tests.

Done when typecheck and the renderer tests pass. Report what you decided and what you could not verify.
