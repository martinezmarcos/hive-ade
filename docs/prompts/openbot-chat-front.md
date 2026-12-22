# Front: a chat with the agents of OpenBot, and a guide to turn it on

Read `OpenBotMessage`, `OpenBotChat` and `chatVersion` in `src/shared/contract/models.ts` and `openbot.chat` in `api.ts`.
The fake backend has a long chat (Ada, busy), a short one that cannot be written to (Mia), an empty one that
answers (Leo) and agents without Local scripts. Only `src/renderer/**` and `docs/front-notes.md`. No new
dependencies. Do not commit. A renderer test does not typecheck until its agent has `chatVersion`.

## 1. The chat, in the main tile of an OpenBot agent in Flow

- The conversation is the body of the tile: header with face, name and state (compact, one or two lines), the messages, and
  the composer always at the bottom of the tile. The tile has the height of the view and the messages scroll
  inside it. Under 1080px follow "Flow scrolling" in the front notes, and keep the composer reachable.
- The user's messages on one side in a quiet bubble, the agent's as plain text with `Prose`, notes centred and small. `by`
  says who wrote instead of the user: "Morning triage" with the routine mark, or the other agent. Time on hover and for screen
  readers, a separator per day. File names as chips that do nothing.
- Consecutive `progress` messages fold under one line, "3 updates", closed by default, except the last group while the
  agent works.
- What it does now goes at the end of the conversation: its steps (`FlowStep`), its failure, and its requests
  (`OpenBotRequests`), so a question is answered where one reads it. Fold steps of a turn that ended.
- Read 60 messages. "Show earlier messages" reads 60 more and keeps the reading position. Read again when `chatVersion`
  changes. Drop answers that arrive late for another agent or an older read. Old text stays on screen while reading.
- Stay at the bottom only if the reader was there; otherwise a small "New messages" button. Opening an agent
  starts at the bottom.
- Sending: the message shows at once as "Sending…", then gives way to the one from the chat, never twice. If it fails,
  the text goes back to the composer with the error. `queued` says "Waits for it to finish". Enter sends, Shift+Enter makes a line, the composer grows to 8 lines.
  Each agent keeps its draft while Flow is open.
- Empty chat: "No messages yet." An error of `chat` shows its message and "Try again", without hiding the composer.
- `Prose` has no tables: add them (`| a | b |` with a separator row), scrolling sideways inside the message, and show `*italics*`.
  Text is never markup and never loads an image. It is also used by Inbox: do not break it.

## 2. The guide to turn on Local scripts

People open this and do not know they have to turn something on in another app. They have to see it, know why, and
do it without guessing. One component, in three places:

- In the chat of an agent that is not `reachable`, in place of the composer. The chat above is still readable.
- When OpenBot is running and no agent is reachable: a card at the top of the OpenBot group in the Flow list, "Talk to your agents from
  Hive", one line of why, and "Set up", which opens the guide in a dialog. "Not now" hides it until Hive restarts.
- In the "Send to OpenBot" dialog, when nobody can receive.

What the guide says, as numbered steps:

- For one agent: 1. "Show OpenBot" (button, `openbot.open`). 2. Open the chat of Mia, then its settings in the side panel.
  3. Under Permissions, turn on Local scripts.
- "All agents at once", as a second tab or switch, chosen by default in the dialog: 1. "Show OpenBot". 2. Point at the server button at the bottom of
  the bar on the left and choose Server settings. 3. Open Agent defaults, choose Local scripts, and use "Set all" to turn it on.
- Always visible, not in a tooltip: "Any program on this computer can then message these agents, run their routines and answer their approvals."
- A live line: "Waiting for Local scripts…". Hive notices by itself. When it turns on, the guide gives way to the
  composer with "You can write to Mia now", focused only if the focus was in the guide. In the dialog it says which agents are ready.
- With OpenBot closed the only step is "Open OpenBot"; the rest shows once it runs and is still needed.

Replace the old setup block and notes that say the same (`openBotMessageSetup`, `openBotMessageNote`, `openBotSendNote`), so each place says it once.

Both themes, 390 to 1600 px, keyboard, focus kept on live updates, reduced motion. Controls and tokens Flow already has. Put
rules (grouping of progress and days, pending message against the chat, which guide to show) in pure functions with
tests. Update the front notes. Done when `npm run typecheck` and the renderer tests pass. Report decisions and what you could not verify.
