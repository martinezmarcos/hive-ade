# Future: OpenBot in Hive

Ideas for later. They come from reading
[t3-openbot](https://github.com/MateuszJuszczyk/t3-openbot), a frontend for T3 Code that shows OpenBot
agents above its threads. It was read on 2026-12-21, not run.

## Decision

Take ideas from it, with our own code. Do not integrate it.

- **License.** It bundles OpenBot's client, which is PolyForm Noncommercial. Hive is MIT. The repo has no
  license for its own code either, so nothing is copied from it without permission.
- **Upkeep.** It builds on internal modules of OpenBot pinned at v0.91.1. OpenBot is at v0.94.0.
- **Security.** It keeps the session in `localStorage`, and needs a local proxy that is always on.

Hive stays with what it has: OpenBot's database, read only, and its Local scripts API to act.

## In order

### 0. Finish the chat (done, 0.1.24)

Read an agent's main chat, write to it, and the guide to turn on Local scripts.

### 1. Know which message was sent (done, 0.1.26)

`POST /v1/agents/:id/messages` answers with a `messageId` and its deliveries. `scripts.ts` drops them, so
the front guesses which message is its own by time and known ids.

- That `messageId` is not the id in `projection_thread_messages`: none of 144 matched in a real database.
  The delivery id does match. The chat's messages carry it in `message_json`, as `delivery.id`.
- `openbot.send` returns the delivery id, and the chat matches the pending message with it.
- `GET /v1/agents/:id/deliveries/:deliveryId` tells if it is queued, running or failed.

### 2. Routine runs in the chat (done, 0.1.26)

Also run, pause and resume them, in the chat and in Automations.

The chat leaves out the `routine-run-event` messages. Show one row per run, with its last status, and its
error if it failed.

### 3. Channels and threads, read only

Both are in the database: `projection_channels`, `projection_channel_messages` and
`projection_agent_threads`. Local scripts has no route to write to them, so writing stays in OpenBot.

### 4. Agents in the sidebar, with unread marks (done, next release)

Agents above the projects, those that need an answer first. Few by default, with a way to see the rest and
to fold the group. `projection_thread_reads` says how far each chat was read.

- Hive cannot mark a chat as read in OpenBot, so it keeps its own marks in `openbot-read.json`. What was read in either counts.

### 5. Change the model and start a new chat

Local scripts has `POST /v1/agents/:id/settings` and `/context/clear`. A new chat makes the agent forget
the current one, so it asks for confirmation.

## Not possible with Local scripts today

Stopping a turn and sending attachments. They stay in OpenBot unless its API adds them.

## Remote servers

Out of scope. Local scripts only reaches the OpenBot on this computer. Agents on another one need OpenBot's
own client (account, WebRTC, encrypted relay). If that is ever wanted, ask OpenBot for permission first.
The calls would go through the main process, with no proxy, and the session would be stored encrypted.
