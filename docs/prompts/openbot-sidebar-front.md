# Front: the agents of OpenBot in the sidebar, with unread marks

Read `OpenBotAgent.unread`, `OpenBotChat.readMark` and `UiState.leftSidebar.agentsCollapsed` in `src/shared/contract/models.ts`, and `openbot.markRead` in
`api.ts`. The fake backend has 8 agents: some need an answer, Ada works, Mia and Sol have unread answers, Leo and Kai are quiet. Only
`src/renderer/**` and `docs/front-notes.md`. No new dependencies. Do not commit.

## 1. The group, in the sidebar above "Projects"

- A heading "Agents" like the one of Projects, with a fold control. Folded, it keeps one line that still says if somebody needs an answer or has something unread. `agentsCollapsed` keeps it, through the same path that saves the
  rest of the window state.
- Nothing at all when OpenBot is absent, unreadable or has no agents: no heading and no empty space. It must not flash while loading.
- One compact row per agent, as tall as a session row of a project: its face, its name, and at the end what matters: needs an answer, working, failed, or the
  number of unread. State is told by shape and by a label for screen readers, not only by color.
- Order: needs an answer, then unread, then working, then the most recent. At most 5 rows; those that need an answer or have unread always show, even
  if they are more, up to 8. "Show all (20)" and "Show fewer" for the rest. A real installation has 20 agents, most of them quiet. A row must not jump from
  under the pointer or lose the focus when the state changes: keep the order while the pointer or the focus is inside, and sort again when it leaves.
- The projects matter more: the group takes at most 40% of the height of the sidebar and scrolls inside.
- Clicking opens that agent in Flow, through the same path as a notification (`revealOpenBot`). The row of the agent open in Flow is marked as current.
- With OpenBot closed the rows stay, quiet, and the heading says "Not running".

## 2. Read marks

- The chat of an agent, once its newest messages were on screen with the window visible and focused, and the reader at the bottom, calls `markRead` with the `readMark` of
  that chat. Not when the reader is further up: then it waits until they get to the bottom. Once per mark, and an error is ignored.
- The rows of agents in Flow show the same unread number.

The sidebar uses the shared watcher of `useOpenBot`, only while the sidebar is open. The snapshot arrives often: only the group may redraw, not the projects.

Both themes, sidebar from its narrowest to its widest, windows from 390 to 1600 px, keyboard, reduced motion. Controls and tokens the sidebar already has. Put the
order, the cut and what each row says in pure functions with tests. `openbotRules.test.ts` does not typecheck until its agent has `unread`. Update the
front notes. Done when `npm run typecheck` and the renderer tests pass. Report decisions and what you could not verify.
