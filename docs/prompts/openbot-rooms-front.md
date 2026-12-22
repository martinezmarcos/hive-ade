# Front: change the model, start a new chat, and read channels and threads

Read `OpenBotAgent.model` and `effort`, `OpenBotMessage.from` (`new-chat`) and `agentId`, `OpenBotChannel`, `OpenBotThread` and `OpenBotModel` in
`src/shared/contract/models.ts`, and `openbot.models`, `setModel`, `newChat`, `channel` and `thread` in `api.ts`. The fake backend has two channels (Launch, and Docs, which is
empty), two threads (one of Mia, that works, and one of Sol, that failed), and refuses a model whose id has a space or begins with x. Leo is free and Ada busy. Only `src/renderer/**` and
`docs/front-notes.md`. No new dependencies. Do not commit.

## 1. The model, in the header of an agent's chat

- The header says the model beside the provider mark, short enough for 390 px, whole in the title. For a `reachable` agent it is a button that opens a small panel: the known
  models, those of its own provider first and the others grouped by provider, the current one marked, a field to type another id of its provider, and the effort (None, Minimal, Low,
  Medium, High, Extra high, Max, and "Usual for the model", which sends null). "Change" sends once. A refusal shows OpenBot's message whole, with line wrapping, and keeps the panel open: it lists the models that exist.
- Choosing a model of another provider says "It moves to Codex" before the change.
- While the agent works, the panel says that it takes effect after this. The header shows only what the snapshot says.

## 2. A new chat

- "New chat" in the same header, for a `reachable` agent. It asks once in place: "Mia will forget this chat. The messages stay here." with "Start new chat" and "Cancel". Off while the agent works or
  waits for an answer, with the reason in its title. A failure shows its message.
- A `new-chat` message is a separator across the chat, "New chat", with its time in the title. What is above it is a bit quieter, still readable (AA contrast). It is not a group, a progress message or a day.

## 3. Channels and threads, read only

- In Flow, under the agents of OpenBot in the list: "Channels", one row each (name, and how long ago), and the threads under the agent they belong to, folded as "2 threads". Nothing
  when there are none. A failed or working thread shows its state.
- Selecting one shows it in the main tile with the same history as an agent's chat: earlier messages, "New messages", staying at the bottom, day separators, progress folded per agent. Take that history out of
  `OpenBotChat` into one component that both use, instead of a copy. The three kinds must not mix answers that arrive late.
- In a channel each run of messages of one agent begins with its face and name (`agentId`, `by`). A `note` with `by` is what the lead asked of somebody: quiet, folded to 3 lines when long.
- Header of a channel: its name, `about`, and the faces of its members with the lead first and named for screen readers. Of a thread: its title, its agent (a link to it) and state, with `error`.
- Where the composer would be: "Read only. Write in OpenBot." and the button that shows it. No composer.
- They call no `markRead`.

`OpenBotState` has `channels` and `threads` now, so some tests do not typecheck until their fixtures have them, and `model`, `effort` and `agentId`.

Both themes, 390 to 1600 px, keyboard (Escape closes the panel and gives the focus back), reduced motion. Controls and tokens Flow already has. Rules in pure functions with tests. Update the front notes. Done when
`npm run typecheck` and the renderer tests pass. Report decisions and what you could not verify.
