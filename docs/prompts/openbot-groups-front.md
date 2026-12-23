# Front: the groups of OpenBot

In OpenBot several agents work together in a channel. One of them leads: it splits what the user asks into tasks and gives them to the others. Hive already shows its conversation, hidden at the
bottom of Flow, with a row of small faces. The user wants to see the team as a team: who leads, who is in it, who does what now. Work only in `src/renderer/**` and `docs/front-notes.md`. No new
dependencies. Do not commit.

Read `OpenBotChannel`, `OpenBotTask` and `OpenBotTaskState` in `src/shared/contract/models.ts`, and `openbot.channel` and `openbot.markRead` (it takes a channel too now) in `api.ts`. In the fake backend, Launch has
eight members, Ivy leads, nine tasks in every state on three levels, one of an agent that is gone (`b-gone`), and 3 unread. Docs has nothing yet. The interface calls them **Groups**, never channels.

## 1. In the sidebar

- Under the agents, inside the same section, "Groups": one row each. The face of the lead with one or two more behind it, stacked, as a group picture; the name; a working mark while `working` is not empty; the unread count.
  Same height, type and tokens as the rows of agents. Title and accessible name: "Launch, led by Ivy, 8 agents, 2 working, 3 unread".
- Those with something unread or at work first, then by `at`. Three by default, and all with the same "Show all" as the agents. The list must not reorder under the pointer or the focus, as with agents.
- It opens the group in Flow, and the row is marked as current there. `revealOpenBot` only knows agents today: extend it without breaking its other uses (notifications, routines).
- Folded, the section's unread count includes the groups. With agents but no groups, nothing changes. When OpenBot is closed the groups stay, with no working mark.

## 2. The group in Flow

One tile with a header and three views in a segmented control that Flow already has a style for: **Chat**, **Tasks**, **Team**. The chosen one is kept per group while Hive is open. It opens in Tasks when somebody works or something failed in the last request, or else in Chat.

- **Header.** Name, `about`, the stacked faces with the lead first, and one line that sums it up: "2 of 8 working · 4 of 6 tasks done" for the last request. The button that shows OpenBot. A button "Message Ivy" (the lead) that opens the chat of the lead in
  Flow with its composer: OpenBot takes no messages for a group from outside. Say so in its title. Only while there is a lead.
- **Tasks.** One block per request of the user (tasks without parent), the last one open and first, the older ones folded with their state, title and how long ago. Inside, the tree of its tasks to any depth: state icon, title on up to two lines, face and name of who does it,
  time it took or has been going on, "after Review the checkout…" when it waits for others that did not end, "try 3" when it was tried again. A row opens its whole `text`, `expected` and `error`. The error of a failed one shows without opening. Indent by at most 3 levels, so 390 px still fits.
  `queued`, `waiting`, `paused` and `cancelled` must read as different things, with words and not only color. An agent that is gone shows as "Removed agent".
- **Team.** The lead first and marked "Lead" in words, then those at work, then the others. Each: face, name, role, its model, what it does now for this group (its working task) or its last one, its own state when it needs an answer. A click opens that agent. Two columns when there is room.
- **Chat.** What there is today, as it is. Mark it as read with `markRead(channel.id, chat.readMark)` under the same rules as the chat of an agent: visible, at the bottom and the window focused. Threads still never do.
- Empty states: Docs has no messages and no tasks. "Nothing asked yet."
- What a snapshot changes must not close what the user opened, move the scroll or lose the focus.

## 3. In the list of Flow

- "Groups" goes above the agents of OpenBot, with the same group picture as the sidebar, state, unread and summary line instead of only the age.
- An agent that works for a group says so in its row when it is in `working`: "Working · in Launch".

Look at how it feels, not only at whether it is there: calm, dense and tidy, as the rest of Hive. Motion only where something changes place or opens, quick, and none with reduced motion. Both themes, 390 to 1600 px, long names, 20 members, 60 tasks, keyboard with visible focus. Nothing that ticks each
second may draw the whole tree again. Reuse the components and tokens there are; remove what this leaves unused. Rules (order, summary, tree, last request, default view) in pure functions with tests. Update `docs/front-notes.md`.
Done when `npm run typecheck`, the renderer tests and `npm run build` pass. Report decisions and what you could not verify.
