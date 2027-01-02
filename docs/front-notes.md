# Build 1 renderer handoff

The renderer uses the shared bridge and the bundled fake backend. Orca's project hierarchy and MonoCode's inset frame were visual references. Hive uses four provider outlines adapted from MonoCode (MIT). For NOTICE, the upstream files are `src/assets/providers/claude.svg`, `codex.svg`, `antigravity.svg` and `opencode.svg` in that directory. Their inline SVG adaptation lives in `src/renderer/src/components/AgentMark.tsx`. No dependencies were added.

## Contract requests

**Agent menu clicks after terminal attach.** The PTY host's `Session.attach()` uses xterm's SerializeAddon, which restores mouse tracking (such as DECSET 1000) but omits the active mouse encoding (such as SGR, DECSET 1006). A fresh renderer then emits legacy reports on `onBinary` instead of SGR reports on `onData`. Preserve the active mouse encoding in the terminal snapshot, including on the first attach, and expose a byte-preserving write path for legacy mouse reports. The current `terminals.write` path writes UTF-8 strings to the PTY. Cover clicks after a tab switch and in columns beyond the ASCII range.

Done: worktree rename and persistent clear. Reopen came later, see Closing below.

Explorer, Search and Source Control have view selectors and Build 2 placeholders. The status bar shows worktree and terminal context and reserves space for Build 3 usage.

## Verification

`npm run check` passed. Chromium was checked at 1440×900 and 760×480 with dark glass, light glass and solid surfaces. Fake-backend interaction checks covered project and tab ordering, sidebar and split resizing, layout saves, empty states, dirty removal, terminal input, detached output, tab reopening, shortcut overrides and WebGL context loss. The Build 1 reviewer also exercised the layout, terminal lifecycle and shortcuts in Electron.

After review, Chromium screenshots covered both sizes in dark glass, light glass and solid over bright, dark and busy wallpaper images. Interaction checks covered pane-local find and Escape, background-tab middle-click, double-click rename, split and single-pane chrome, scrollbar visibility and dragging, opacity settings, and both reduced-motion controls. The native compositor and title-bar hit testing still need an Electron check with the revised renderer.

# Build 2 renderer

Files, search, source control, diffs, the palette and Home are real. Open files live in `state/docs.ts`, outside React, so unsaved edits survive tab and worktree changes. A single click in a list opens a preview tab that the next click reuses.

`terminal/session.ts` patches one private method of `@xterm/addon-webgl` 0.19, which paints opaque boxes behind italic, dim and underlined text on a transparent background. Check it again when that package is updated.

Motion has one pace, `--t` and `--ease` (0.24 s, fast start and soft end). Tabs use `components/glide.ts`: what exists slides to its new place and what is new fades in there. Project folders keep their own 0.26 s unfold. The file explorer does not animate its rows: opening a folder has to feel instant.

Only empty parts of the title bar may have `app-region: drag`. The window manager takes every click on a dragging area, and scripted clicks do not show it, so test the title bar with a real pointer.

Not used yet: the `git.changesView` tree option and the settings screen (build 4).

## Inbox

The main area shows one view at a time (`state/view.ts`). Tabs and the right panel belong to a worktree, so they leave with it, and shortcuts for tabs do nothing in other views.

The inbox lists open work assigned to the user in GitHub, Linear, Jira Cloud, GitLab and Azure DevOps. Main keeps the tokens, sealed with the system keyring, in `inbox.json`; the renderer never receives them. Without a keyring a token lasts until Hive closes, and the screen says so. GitHub goes through the `gh` CLI.

Titles, descriptions and comments are written by other people. `Prose` builds elements from a few marks and never sets HTML or loads images, and the prompt of "Start work" marks the description as not coming from the user.

## Automations

Main decides when to run (`src/main/services/automations.ts`) and opens the agent's terminal, so a run needs no screen. The renderer gives that terminal a tab with `adoptTerminal` when its worktree is already loaded. `started` means the agent is open. Whether it has finished is in the terminal's agent state.

# Build 3: accounts, usage and agent state

**Accounts.** Every login is a folder of its CLI (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`). The usual one is left alone, and the ones Hive adds live in `accounts/` in its data folder, with links to the user's settings, skills and plugins. Hive reads no tokens: it asks `claude auth status` and `codex app-server`. Antigravity keeps one login in the system keyring, under a fixed name that no setting of 1.5.32 changes, so it has none here. Another `HOME` would separate them, but would also take the user's Git, SSH and npm setup from the agent.

**Usage.** Claude Code answers a `get_usage` control request with data and runs no model (`askUsage` and `readMeters` in `accounts/claude.ts`). The request is not documented, so when nothing comes back Hive reads the text of `/usage` with `parseUsage`. Codex answers with data.

**Agent state.** Claude Code reports through hooks added to that one session with `--settings`, written to a file per terminal so nothing is lost while Hive is closed. Codex, OpenCode 2 and Antigravity 1.4 report through OSC 7501, the Program Status Protocol, which the PTY host reads and answers (`pty-host/status.ts`). OpenCode never says `done`: Hive takes it from working turning idle without Escape or Ctrl+C. Antigravity was only seen reporting that it needs a login. Older versions are judged by OSC 9 (Codex) or by their output.

**Restarting** swaps the terminal inside its pane (`restartAgent`). Claude Code, Codex and OpenCode 2 go on with the same conversation. Claude's comes from its hooks, OpenCode's is chosen by Hive, and Codex's is read from the file its process keeps open, which only works on Linux. Logins of Codex share `sessions`. When switching accounts, Codex starts a new conversation. Antigravity begins a new one.

**Closing** a tab keeps its process for a minute, for Reopen. After that a shell comes back with its old text and a new process, and an agent with its conversation. Quitting Hive ends the process of what was closed, but the tab can still be reopened the next time, with its text or conversation (`closed.json`, up to 1,000 lines of each shell).

**Restarting the computer.** The PTY host writes the screen and the folder of every open terminal to `screens/`, at most 3 s after new output and at once on SIGTERM. A shell starts again there, under its old text. An agent goes on with its conversation, and one whose conversation is not known gets its old text. While the system shuts down, or when a signal ended a shell, its pane is not taken for closed.

Open: there is no screen yet for the notification, usage and `onSwitch` settings (build 4).

# Build 4

Settings opens from the sidebar gear, the palette, or the configured Open settings shortcut. All eight sections support search and confirmed resets. Slider edits preview immediately and share the renderer’s settings write queue. Shortcut conflicts stay editable. General supplies the palette and menus with quick commands and Open in applications. Source Control can fold changes by folder and stage or unstage its descendants.

Chromium verification on the fake backend covered every section at 1440×900 and 760×480 in dark glass, light glass and solid. Interaction checks covered recording, conflicts, argument and environment editing, command ordering and launch, section resets, unsaved-file restart confirmation and folder staging. Checked in Electron too: installed fonts, opening a folder in another application, quick commands, sending the test notification, staging folders in a real repository, and restarting with a terminal still running. No new contract requests.

# Build 5: polish

Started by Astra, which ran out of quota, and finished by Claude.

**First script.** 2.9 MB became 1.8 MB. The editor, Inbox, Automations and Settings load when first opened. `state/docs.ts` imports only types from CodeMirror: one value import there puts the whole editor back.

**Loading and errors.** `LoadNote` is the line for both, with Retry. Its loading text waits `--t`, so a fast answer never flashes it. A failed refresh keeps what was on screen and adds the line above. `watchSnapshot` is the "subscribe, then fetch" of the stores, and an event beats a read in flight.

**Dialogs** mount as their own component and close in its layout cleanup. If the component stays and only returns null, the element leaves the page before it closes, and the focus goes to the body instead of the terminal.

**Transparency belongs to the user.** The setting moves the glass within the range where text can be read: 75% to 100% in light and 70% to 100% in dark, popovers included. Dark used the setting as entered until a pale wallpaper at 15% left even white text near 2:1. Dark tiles are smoked (a black wash) rather than lightened, and `appearance.test.ts` checks both palettes over black and white desktops. Solid and reduced-effects modes still use opaque surfaces.

Not done: a hundred tabs, a thousand changed files and 2560x1440 were not checked.

**Windows.** Terminals use the console that comes with node-pty (`useConptyDll`), so Windows 10 and 11 get the same one. The PTY host listens on a named pipe. A new terminal is PowerShell 7, or Windows PowerShell, and Hive wraps its prompt to learn the folder (OSC 9;9), because Windows does not say where another process is. `command.ts` starts what npm installs as `.cmd` without cmd.exe, which would cut and expand the arguments. Claude Code runs Hive's hooks with the Bash of Git for Windows. The conversation of Codex is the one started in that folder since the terminal was, and is left alone when there are several. The window is solid there. An update of Hive ends the running terminals, which come back like after a restart of the computer. A Claude Code typed into a shell goes on with its conversation: `windows-processes.ts` finds it, because there is no `/proc`.

**AppImage.** Its files are a disk that goes away with the window, so the PTY host starts the AppImage again to get its own (`hostCommand`). Its variables are kept out of the terminals (`cleanEnv`). 

**Updates.** A push to `main` with a new version in `package.json` publishes a release (`release.yml`). Hive looks for it at the start and every four hours, and shows a button in the title bar: one press downloads it, installs it and opens Hive again. electron-updater finds, downloads and checks the file against the sum in the release. `installer.ts` replaces the AppImage, or asks for the password and calls pacman. On Windows the installer does it, and has to end the running terminals, which come back with their text. `e2e/update.test.ts` updates a real copy to a version 9.9.9.

## Stats model filter

`ActivityRow` and `PullRequestStat` lack model attribution. To report agents started, time working and pull requests for a selected model, Stats needs model attribution on those records from main. The renderer shows those figures as unavailable while a model is selected.

## Flow

- Add a configurable `flow.open` command to KEYBINDINGS.

Flow is a responsive bento with a scrollable worktree graph, the selected agent or branch, and contextual tiles for next steps, nested subagents, changes, questions and pull requests. Empty tiles are omitted. Selection starts with the most important activity and stays on the chosen row and agent until they disappear. Open PRs join their local branch by project and branch name, and quiet rows fold per project.

Activity and PR snapshots still subscribe before fetching. PRs refresh once a minute while the view is visible. Running output retains its DOM lines, scroll anchor and selection, full logs refresh while open, and question answers and terminal links use the existing contract. Changes use the worktree's aggregate file and line counts. Ahead and behind are omitted because the aggregate has no tracking counts and a separate Git status request would be needed.

The approved palette is scoped to Flow. Flow shares the app and card glass surfaces and the Stats wash for tiles. The light state colors are darkened for contrast on that material, and the graph curves stop before the transparent state marks. The previous card tree, springs, filter bar and their tests are retired. Browser screenshots and interaction checks remain to be run outside the sandbox.


## Glass and light readability

Flow no longer paints an opaque view background. Its tiles, selection, hover, buttons and output use translucent ink veils; the existing app/card alphas make them opaque in solid or reduced-effects mode. Stats already uses the same wash on cards and has no opaque view background. Its chart marks remain filled to represent data.

The surface opacity is now the user's selected value in both themes. Hive subscribes to wallpaper changes before reading the picture, ignores superseded reads, progressively downsamples to 64 cells on the longest side and retains only the first and 99th percentile luminance and the hue of the average RGB color in memory. Missing or undecodable pictures use the worst-case range.

Adaptive smoke is applied once to each text-bearing region, including individual Flow and Stats tiles, while their gaps retain the window surface. The panel and terminal background settings continue to set additional opacity when the user chooses a stronger surface. The contrast calculation uses luminance bounds for saturated wallpaper and the shell tint, with a budget for the adverse hover veil and smaller colored diff highlights. Hover uses 6% ink in dark mode and 5% in light mode, while selection retains the contrast-improving 18% black or 30% white veil without a hover overlay. Persistent tracks, badges and code highlights have their own soft fill. A selected sidebar group containing a selected session uses an 8% or 15% group veil, and the session contributes the remaining composited opacity, keeping the total at the ordinary selection strength. Selected controls and the moving selection indicators have a hairline. Disabled controls use a plain hairline and no fill. The dark shell accent mix is 4%. State marks have separate saturated tokens calculated to meet 3:1, while state text is tinted toward ink only as far as needed for 4.5:1. Modal smoke also supports these colors. Stats captions use individually fitted smoked labels. Secondary text is near-white or near-black. The popup backing accounts for arbitrary content underneath; the update button calculates its supplemental backing from the smoked title bar. Inactive panes retain a border cue controlled by the existing opacity setting instead of dimming their contents.

Both terminal themes now request 4.5:1 and use a transparent RGB reference computed from the wallpaper and effective pane background. Open terminals reconfigure when that measurement changes. Always-light terminals retain their solid light host. The shared WebGL atlas hook adjusts dim foreground colors toward the appropriate contrast pole while retaining hue. Separate alpha blending and the default-background rectangle fix are retained.

Claude message boxes are detected from full-width explicit RGB rows starting with a prompt in managed or detected Claude sessions, including Claude Code 2.1.351's alternate screen. A bounded lookback finds a message above the normal viewport. On the alternate screen, a continuation at row zero can retain the last observed prompt group's color and square top corners after its prompt scrolls away. The remembered color belongs to the terminal. On the WebGL render path, matched rectangle backgrounds are cleared and a reusable DOM layer is updated on xterm's render event. The selection model preserves selected cells, and inverse and unrelated cells retain xterm's rendering. The box follows the original background's light or dark polarity independently of Hive's theme. Its tint follows the accent, or the average wallpaper hue for achromatic accents, capped at approximately 16% HSL saturation with preferred lightness of 10% for dark boxes and 94% for light boxes. The WebGL atlas supplies the actual rendered foreground colors for the visible message glyphs. The box starts at 45% opacity and increases only as needed for 4.5:1 contrast against the composited pane, with a hairline for separation. If no opacity works at the preferred lightness, the tint moves toward its contrast pole. The box extends three pixels over blank neighboring rows, preserving clipped and occupied edges. A clipped terminal frame contains the original FitAddon host and a separate glass layer behind it. The layer measures the cell grid on render and resize, extends up to seven pixels into the left terminal margin, and uses the same pane gap on the right regardless of the unused space after the last column. Corners reduce with available air and a border is omitted at an edge with no room. The host keeps its original margin and content dimensions. The forced-light terminal background covers its frame so the extended glass has a continuous backing. Private hooks follow addon-webgl 0.19 and are guarded, with the original terminal rendering remaining available when the hooks cannot be used. The trimmed 141 × 40 Claude capture is replayed in headless xterm to verify both messages and a clipped continuation. Color tests cover opposite themes, muted chroma, wallpaper hue, minimum opacity and contrast against the rendered foreground. Geometry tests cover the extra air beside blank rows and clipped edges.

The contrast tests cover the black, white, mid-green and saturated wallpaper cases, three accents, both themes and surface opacity of 15%, 49%, 72% and 100%, with hover and selected veils, nested washes and 3:1 state marks. They also verify zero smoke on black and the 60% limit on mid-green in the dark theme. Wallpaper percentiles, dim adjustment and message grouping have unit tests. Live desktop compositing, real wallpaper changes and WebGL pixel/scroll verification remain to be checked in the app.


## Agents launched inside a shell

Tabs, pane headings, the project sidebar and palette use the terminal's managed agent or its detected shell agent for the provider mark. Shell-agent detection arrives through the existing terminal snapshot and changed event, so exiting the agent restores the shell icon. Typed agents have no managed-agent status or timing, and closed shell tabs still reopen as shells. The backend detects typed agents on Linux. Usage in the status bar follows the focused terminal's recorded account, including shellAccountId, and labels a different login or an unmanaged shell login without borrowing the active account's usage. Other providers keep their active account. The switch-account dialog counts managed agents and typed agents with known accounts that can be restarted. Typed agents restart in the same shell through `terminals.useAccount`; shells with manually chosen logins keep those logins and do not trigger a dialog by themselves. Claude Code resumes its conversation, and Codex starts a new one. Every requested restart is attempted before the first error is reported. New shells inherit the account in use, and existing bash shells use the new account the next time `claude` or `codex` is typed.


## OpenBot

Flow and Automations share a reference-counted OpenBot snapshot watcher with the notification preference in Settings. It subscribes before reading and serializes watch/unwatch across view changes. Absent installations have no OpenBot UI. Flow groups the visible agents under their own heading, folds quiet agents in place, and keeps an explicit selection across updates. Hive's working or waiting agents take priority for the initial choice; visible OpenBot activity can be selected before inactive Hive agents. OpenBot logs use the separate log API.

Automations shows schedules, missed runs, last-run results and full errors. Notification reveals select the corresponding OpenBot agent or focus its routine. Typecheck and renderer unit tests cover the selection, grouping, counts, missed runs and shared watcher lifecycle. Visual checks and live notification navigation remain to be run in the app.


### OpenBot actions

Flow renders all parts of reachable OpenBot questions and approval requests in the selected agent and Needs you. Typed answers are held by request identity across snapshots. Approvals display every requested detail in full and reset their 600 ms Allow guard whenever the request changes. Empty fields are omitted, with an explicit unknown-folder message for file changes. Conflicts keep the controls waiting for a fresh snapshot. Requests that only OpenBot can handle and agents without Local scripts retain the OpenBot link.

Reachable agents can receive a message from Flow, or an editable draft from an Inbox item or Hive worktree. While OpenBot is running, unreachable agents in the main tile show a compact message setup block with the Local scripts steps, permission warning and automatic composer availability. Show OpenBot is secondary while running, including beside the reachable composer. When closed, Open OpenBot is primary with the existing note. External questions keep a single action, and the setup block replaces the duplicate question access note in the main tile. Send to OpenBot remains available whenever a known installation has agents, even if none are reachable. The dialog then explains how to enable access. Its button and the routine list button say Show OpenBot while running and Open OpenBot while closed. A fresh reachable snapshot reveals the composer or send picker automatically. Drafts include only the item title and link, or the worktree folder and branch. The send dialog confirms success and can reveal the recipient in Flow. Stats exposes Source only when OpenBot appears in the snapshot and applies it across spend, sessions, activity and PRs.

The update button uses the glass ink wash, a hairline and a top highlight in every phase. Dark glass uses a 12% ink veil (14% on hover), with supplemental backing computed from the adaptive glass reference when required. Reduced effects uses the solid shell color. The renderer tests cover contrast, answer completeness, approval timing, draft content and source filtering. Real OpenBot requests and desktop rendering remain to be verified.

### OpenBot faces

Flow, routine rows and the send picker display OpenBot's own avatar from the snapshot. The two bundled WebP sheets are loaded once, and a canvas composites the tinted body and original eyes at 80 × 80 pixels, cached by shape, expression and color. The face reserves its display size while loading and is decorative beside the name. The provider mark is retained in the OpenBot main tile beside its provider name. The ramp, cell mapping and alpha adjustment have unit tests. Visual checks in both themes at 390 px remain outstanding because the sandbox blocked the local development server.

## Flow scrolling

Below 1080px the page is the only vertical scroller: a Worktrees list scrolling inside it held the wheel at each end before handing it over. Above that, Worktrees and Pull requests scroll on their own. The one-second clock re-renders only the agent tile; Worktrees and Pulls are memoized and need a stable `choose`.


## Hover spacing and font choices

Interactive rows have padded, rounded hit areas. Flow pull and step rows extend ten pixels into tile padding, with the pull list reserving the same space inside its scrolling viewport. Worktree and quiet rows retain their rail alignment. Sidebar, file, Inbox, automation and Stats controls have padded edges and the selected row does not gain an additional hover fill.

The interface and terminal font fields now use the installed UI SDK combobox with a freely editable query, an all-font dropdown, case-insensitive filtering and font previews. Choosing an option or committing typed text on Enter or blur saves the font. Escape dismisses the list, and typing alone never saves. The list uses Hive's popup styling and defers offscreen font rendering with content visibility. The renderer tests cover filtering, free text and choice rules, as well as the updated contrast budget. Native font datalists have been removed. Visual checks in the running app remain outstanding.


## Agents of several accounts

Adding a pane shares the space of its tab equally again. Sizes the user drags stay until the next pane is added. With two or more signed-in accounts of one provider, the new session menu, the home list and the palette offer the agent once per account, the one in use first, and the pane menu can split with an agent of a chosen account. Pane headings then name the account. `terminals.create` takes `accountId` for this. Claude Code agents of every account Hive knows share the list of running sessions, so they find and message each other with Claude Code's own cross-session messaging.

An agent can open another one with `hive-agent`, a script Hive puts last in the PATH of its terminals. `terminal.opened` says which pane it belongs beside, and the layout adds it there without moving the focus. The agent that asks picks the provider, account, name and message. The command line comes only from `agents.<id>.calledAs` in settings, shown as "When another agent opens it". Empty uses the usual command, arguments and permissions. One Claude Code opened by another is asked, at the end of its message, to send a summary back to it.

`hive-agent result <name>` waits until an agent opened that way is done and prints its last message, which Hive reads from the conversation the agent keeps on disk (`last-answer.ts`). So it needs nothing from the agent, and works for Claude Code, Codex and OpenCode 2. Antigravity's are not read. An answer over 3000 characters is cut, because it stays in the context of the one that asked, and `--full` prints it all. Only agents opened with `hive-agent` in the same worktree can be read. On Windows the command needs the shell that Claude Code brings, so Codex can be asked there but cannot ask.

## Review

Review opens from Source Control, the command palette and the global shortcut. Each worktree has one persistent review tab. File sections retain their measured height when offscreen editors are destroyed. Inline and side-by-side views share source line mappings, whitespace settings and an unchanged-lines toggle. Comments relocate by matching whole quoted lines, with the nearest match winning, and missing or outdated comments remain accessible.

Review delivery uses the last active terminal when available, shows live agent availability, and adopts newly created sessions. A draft delivery reveals the terminal with the Enter instruction and a clear-comments action. The merged contract supplies Git's empty-tree hash for repositories with no commits.

Renderer tests cover quoted-line relocation, inline source lines, side-by-side alignment and keeping commented lines visible. The fake-backend server could not bind within the sandbox, and the escalation request failed. Browser interaction, theme contrast and large-review scrolling therefore remain to be verified in the running app.

### Review second pass

Review uses the custom source-number gutter alone. Comment hosts have padding and are measured again on resize. In split view every comment reserves an equal block on the paired row, and both editors share horizontal scrolling with viewport-width comment boxes. Review actions sit in one compact toolbar, file headings stick to the scroll viewport, and Source Control has a dedicated Review action.

The send picker selects the last available agent, falling back to the first available session or installed agent. A selected session that becomes busy stays selected with Send disabled. Successful delivery expires after five seconds or when editing a comment. Draft delivery persists until cleared or the terminal reports working. The merged contract supplies the empty-tree hash directly.

Typecheck, all 150 renderer tests and the production build pass, including recipient selection and paired-row placement. The full check encountered backend Git and PTY failures in this environment. Browser verification remains outstanding because binding the fake server was denied and the escalation requests for the server and full check failed.

## Worktree setup

"Worktree setup…" in the menu of a Git project edits the command and the files to copy. The "Create worktree" dialog sums them up and leads there without losing what was typed. `ask` now takes fields of several lines and an `onSubmit`: the dialog stays open while it runs, cannot be sent twice, and keeps the values when it fails. Work started from the Inbox opens its agent beside the Setup tab, in front.

## Pull requests

Source Control and Review share one button: it creates the pull request of the branch, or shows its number, state and checks and opens its panel. Flow opens the same panel. The panel asks again every 15 s while a check runs or GitHub is still working out the merge, only while visible. Merging asks once more, sends the commit that was on screen, and afterwards offers to remove the worktree. The rules are pure functions in `state/pullRules.ts`.

### Since the last review

Once a review was sent, "Since last review" shows only what changed after it. Comments on files outside that view are counted, not marked as outdated. When Git no longer has those files, the view goes back to all the changes and says why.

### OpenBot chat and Local scripts

Flow's selected OpenBot agent now has a chat with a compact header, paginated history, progress groups, last-turn steps and inline requests. At wide sizes the history scrolls within the main tile. At narrow sizes the Flow page scrolls. Drafts and optimistic sends belong to each agent for the lifetime of Flow. Chat reads use the agent's chatVersion, cancel obsolete results, and keep prior messages visible during refreshes. The contract returns a bounded tail of up to 500 messages, so the earlier-message control loads progressively up to that bound. Pending sends match their delivery IDs. Only a null delivery ID uses the timestamp and previously observed message IDs, with the old 20-second fallback.

The same numbered Local scripts guide appears in the chat, the Flow setup dialog and the Send to OpenBot dialog. The setup card can be dismissed for the current renderer lifetime. Dialogs default to all agents, and a chat defaults to its own agent. The watcher reveals the composer and readiness status when access changes. Prose supports image-free Markdown tables and italics in both chat and Inbox.

The card sits under the list, outside what scrolls, so it is seen with many projects. Choosing an agent in a single column brings its composer into view, and sending goes to the end of the chat.

Checked in a browser on the fake backend, in both themes, at 390, 900 and 1440 px: sending, queued messages, earlier messages, and access turning on with the focus in the guide. Sending to a real OpenBot is not.

### OpenBot delivery and routines

Pending messages poll delivery while visible and retain queued status until a matching chat message arrives. Failed delivery restores the draft when the composer is empty. Identified sends can coexist, and a null delivery uses the existing single-message fallback. Run messages show state and elapsed time, and long instructions fold. Routine notes appear individually. Flow and Automations share routine actions, in-place run confirmation and the Local scripts guide. Routine state follows the OpenBot snapshot.

Checked in a browser on the fake backend, in both themes, at 390 and 1440 px: two equal messages in a row, a double click on Run, pausing, and runs in the chat and in Automations. Sending, pausing, resuming and running were checked against a real OpenBot 0.92, through the main process and without the window.

### OpenBot agents in the sidebar

The Agents group above Projects uses the shared OpenBot watcher while the sidebar is open. Its fold is saved in window state. It shows five agents by default, extending to eight for questions and unread answers, with an expansion control for the full list. The visible order and membership stay fixed while the pointer or keyboard focus is inside the group, and update when both leave. Closed OpenBot agents keep their stored unread counts and have quiet activity states. The group has its own scroll area capped at 40% of the sidebar. A row uses the notification reveal path and shows the selected Flow agent.

Flow displays unread counts on agent rows. Chat read marks are attempted once per agent and mark during the renderer lifetime, when the newest message group has been visible in a focused, visible window and the reader has reached the bottom. Errors are ignored.

Typecheck, all 167 renderer tests (31 files), and the production build passed. Vitest needed the runner config loader because node_modules is read-only here.

In a low window the projects keep their room first. Checked in a browser on the fake backend, in both themes, at 900×600 and 1440×900: the order, the full list, folding, opening an agent, and its count going away once read. A real OpenBot with many agents is not.

### OpenBot models, new chats, channels and threads

The agent header uses the snapshot's model and provider mark. The model popover groups known models by provider, accepts another ID for the current provider, and sends the selected effort (null keeps the effort when the model has it). It retains the full refusal and waits for the snapshot to show changes. New chat uses an in-place confirmation and is disabled during active turns, requests or known queued messages.

Agent chats, channels and threads share the history component, including bounded pagination, scroll anchoring, progress grouping and new-message navigation. Selection keys include the room kind, and obsolete reads are discarded when changing rooms or versions. Reset messages have their own separator and earlier messages are drawn at 72% opacity. Channel messages identify agent runs, and threads are folded beneath their owner. Channel and thread views have a read-only footer and only agent histories mark messages read.

Checked in a browser on the fake backend, in both themes at 1440×900 and at 390×800: a channel, a thread and its owner, a refused and an accepted model, the focus after Escape, a new chat, and both controls while the agent works.

## Bots and teams

What the user calls a bot, or a team when it has members, is a harness in the code and in the contract. The view has one list for each. The word harness is not shown any more.

- **Faces** are Hive's own (`contract/bots.ts`, `BotFace.tsx`): the six chess pieces in flat shapes of any color, as vectors. New bots get a piece that no other has. One part of a piece moves as the piece does on the board, only while its bot works, under the pointer and in the editor. A harness saved before faces gets one from its id, so it is always the same. `WorkerMark` shows the face where the mark of Claude Code was: sessions, tabs, panes, cards and menus.
- **Conversation**: `harnesses.open()` goes to the terminal where the bot last wrote, or resumes that conversation in the worktree where it was. Hive keeps the last one of each bot in `bot-talks.json`. One where nobody wrote does not count, and neither does what it does for a card or an automation (`task` in `terminals.create`). When one of its terminals waits for an answer, that one goes first. When the worktree or the conversation is gone, it starts in the selected worktree, or in the bot's own project.
- **Places**: a click on a bot goes on with its last conversation. Its menu, in the sidebar and in the view, also starts a new one in any worktree where it may work (`BotPlaces`).
- **Sidebar**: bots keep the order of the list, five at first. The dot says the most urgent state of all the terminals of a bot.

- **Teams** have members written in them, and bots of the user linked by id (`botId`), so a change to the bot is a change in every team. A bot in a team cannot be removed. One with the login of the lead runs inside it as a subagent. One with another login, of Codex, or with a long role works apart: the lead opens it with `hive-agent bot`, waits with `hive-agent result` and goes on with `hive-agent tell`, which are allowed for it beforehand. Hive decides which when the lead starts.
- **Codex**: a bot can be one. Its role goes in `developer_instructions`, and read only is its own sandbox, without full access. Checks, the model, connectors and leading a team are only for Claude Code.

`WorkerChoice` is how a card and an automation choose between an agent and a bot.

## Harnesses

The Harnesses view follows the Automations layout and watches the harness snapshot. Presets, duplicates and new empty drafts are unsaved until Create. The list opens a compatible harness in the selected worktree with the active Claude account. Tab, Home, palette and split menus offer compatible harnesses with the same account choices as Claude Code. A terminal keeps the harness name from its snapshot, and its check state has a labeled indicator in the pane, tab and project sidebar. Escape and the form's back and cancel buttons ask before discarding a changed draft.

The Review send picker creates agents through `ReviewTarget`, which has no harnessId. Please add optional harnessId to its new-agent target if harnesses should be available there. The existing closed-tab fallback can recreate a terminal after the backend no longer knows its ID. `ClosedTab.terminals` does not carry a harnessId, so please extend the contract if that fallback should preserve a harness too. Continuations use the existing continueFrom path.

Checked in a browser on the fake backend, in both themes at 1440×900 and at 390×800: creating one from a preset, discarding, opening it, and its checks running and passing. The end-to-end test does it in the real app with a stand-in for Claude Code.

### OpenBot Groups

Groups appear below agents in the sidebar and above agents in Flow's OpenBot list. Sidebar ordering prioritizes unread and working groups, then recency, and holds the visible list steady during pointer and keyboard interaction. The existing reveal path accepts a group ID alongside its existing agent and routine targets. Group chat uses the shared history and read-mark rules; threads remain read only without read marks.

The selected Chat, Tasks or Team view is remembered per group for the renderer lifetime. The initial view is Tasks for active groups or a failed task in the newest request. Task totals count descendants of the newest request, including nested subtasks. Requests and task details use stable IDs and native disclosure controls. Working task durations update locally. Team names and assignments use agent IDs, with missing agents labeled Removed agent. The Message lead action selects the lead's own conversation.

Checked in a browser on the fake backend: dark and light, 1600, 1400 and 390 px, a task opened with the keyboard that stays open and focused through snapshots, an empty group, reading the chat, and the way to the lead's composer. Not checked: 20 members and 60 tasks on screen, and a real group while it works.

### Connectors

`connectors: false` starts Claude Code with `--strict-mcp-config`, so without the MCP servers of the user, the project and claude.ai. Measured with many of them on 2026-12-28: 28,500 tokens at the start instead of 56,500, and a first answer in half the time. Skills stay. Harnesses saved before have them on, and so does an empty one. The presets that only need the code have them off. The agent knows, and tells the user when a task needs one.

### Harness teams

Harness drafts copy members independently of presets and saved harnesses. The form edits one member in place at a time, with focus on the name of a new member. Escape closes the open member before the existing discard flow. Removing a member edits the draft only. Copies take the five member fields from another saved harness or from a preset for one agent, without its own team or checks. Member name validation follows the runtime's normalized call names, so case, accents and punctuation cannot produce colliding members. Save reveals the first invalid member and focuses its first invalid field.

Team rows show their member names and launch menus include the lead in the team count. Team presets precede the single-agent presets. Member edit preferences are retained when the lead is read-only; the form explains the effective restriction.

The model of the lead and of each member is chosen in the same select as the rest of the app. `harnesses.models()` asks the installed Claude Code what it offers to the active account; until it answers, or when it cannot, the aliases that always work are there. A saved model that is no longer offered stays as an option.

The form draws the team as a tree, with the lead on top, after the settings of the lead itself. Lists and presets show the same people as labels.

Checked in a browser on the fake backend, dark at 1400 px and light at 390 px: a team from its preset, adding, validating and removing a member with the focus where it belongs, saving and opening it. Not checked: reduced motion.

A harness can have an account of its own, offered when there are two or more Claude logins. Without one, it starts with the login in use, and the menus let the user pick another. With one, they offer only that, and switching accounts does not move its agents. The whole team shares it, because members run inside the process of the lead. When the account was removed, Hive refuses to open the harness instead of spending another one.

### Harness guide

"Guide me", in the header of Harnesses and above the presets, goes from what the user wants to an agent at work in three steps: a goal, what has to pass, and a first message. The first time, it is what the view offers before the presets. The commands offered come from the files in the root of the project (`package.json` with its package manager, `Cargo.toml`, `go.mod`, `pyproject.toml`, `Makefile`), read through `hive.files`. Scripts that watch or that npm fills in are left out. Goals that change no code, or that leave failing tests on purpose, have none chosen. "Change details" takes the same draft to the form. Escape goes back one step. When opening fails after the harness was saved, trying again changes that one.

Checked in a browser on the fake backend, dark at 1400 px and light at 390 px, with the keyboard for going back.

## Glass on Windows

The window is opaque there (`system.paintsWallpaper`). `Backdrop` paints the wallpaper behind `.app`, blurred once in a canvas 240 px wide and stretched to the display, and `window.moved` only translates it. It shows the wallpaper and never the windows behind. Without a picture that could be measured, the surfaces are solid. The material changes without a restart.

Checked in the real app on Windows 11 with one display at 100%: dark and light, moving, resizing, maximizing, and changing the material. Not checked: several displays, other scales, and a wallpaper per display (Windows keeps those in other files, and only the main copy is read). After changing the desktop to a flat color, Windows may keep the old copy.

`glassShows: windows`, the default, uses the acrylic of Windows 11 22H2 and later (`system.blursWindows`), switched live by main. Windows turns it flat grey without focus, so main tells it that the frame is still active (`keep-blur.ts`, through `koffi`). If that library does not load, `Backdrop` comes back while there is no focus. With Transparency effects off it is the wallpaper all the time, and main asks for the acrylic only once they are on: a window that asks before stays grey for good. Contrast counts on any color behind, so this glass is less clear than over a dark wallpaper.

Before 22H2, and on Windows 10, `Glass shows` is there but disabled, and says what it needs.

`GlassIntro` shows both kinds at the top of Settings, only where the system can blur windows, until the user presses Got it (`ui.glassIntroSeen`).

## Board

Tasks as cards in four fixed columns (`Ctrl+Shift+B`, sidebar and palette). Moving a card only moves it. **Start** opens its agent or harness, in a worktree made for it or in the main checkout. Main then moves the card when the agent enters a state: `working` takes it to In progress, `done` to Review, and a merged pull request to Done, once for each pull request. A card in Done stays there. The rules are pure, in `shared/contract/board.ts`, and the fake backend uses them too.

Moves show at once and stay on top of what `board.changed` says until Hive answers. Dragging is `components/cardDrag.ts`, on pointer events: the card keeps its place in the list, where it would land, and a copy follows the pointer. It reads the layout and not what is painted, because cards may be sliding. On a card, arrows go to another one, and Alt with an arrow moves it. A finger scrolls instead of dragging, and the menu moves cards too.

A card in progress or in review says when another one changed the same files (`board.overlaps`, asked every ten seconds while the board is on screen). Its dialog lists them. It is about files and not lines, so it is a warning and stops nothing. Two cards in the same worktree see each other's work and do not count, and neither does what is already in the main branch.

"Add to board" in the Inbox keeps the item in the card, and its description is read again when the agent starts. A restarted agent keeps its card through `continueFrom`; one restarted without its conversation does not.

Checked in a browser on the fake backend, dark and light, at 1440 and 820 px and at 120%: dragging, cancelling, scrolling a long list, the keyboard, the dialog, filters and a merge. The end-to-end test does a card in the real app on Linux with a stand-in for Claude Code. Not checked: a real merge on GitHub, and dragging on Windows.

## Dictation

`Ctrl+Shift+M` (`terminal.dictate`) listens for the terminal on screen and writes there while the user speaks, also when they go to another tab meanwhile. The same key ends it. The last words change as more is heard, so Hive takes them back with Backspace and writes them again (`correction` in `state/voice.ts`). That only works at the end of what it wrote: when the user types or pastes in that terminal, dictation ends and the text stays. Escape takes back all of it, before the terminal sees the key. It never presses Enter, and the text is always one line, so a mistake runs nothing. The microphone in the status bar does the same with the mouse, keeps the focus in the terminal, and is red while it listens. Until the model of the chosen language is there, both open a dialog with the voice settings (`DictationSetup`).

The renderer only records (`state/microphone.ts`) and sends pieces with `voice.hear`, one at a time, so a slow machine gets longer ones and not a queue. Main downloads TinyASR, checks its hashes and runs its WebAssembly in a thread (`services/voice`), which ends after five minutes without use. Nothing is downloaded before the user agrees. The files are fixed to one commit; `files.ts` has them with the language of each one. Only the microphone is allowed, never the camera.

Measured on Windows 10: the first words come after about a second, and it takes some 40% of one core while it listens. Taking words back was tried in Claude Code, OpenCode and Windows PowerShell, and not in Codex or Antigravity. English terms inside Spanish speech come out wrong often ("rebase del worktree" gave "revase del WordPrey"). TinyASR can be given a vocabulary, but in Spanish it did nothing at a low strength and invented words at a high one, so only English has the setting.

Checked in the real app on Windows 10 with a synthetic voice as the microphone: the download, dictating in Spanish into PowerShell, Escape, and that the camera is refused. Not checked: a person at a real microphone, Linux, a packaged app, and the accuracy of Portuguese, Italian, French and German.

## Markdown and images

`FilePane` shows a Markdown file or an SVG as it reads, with Preview and Edit in the bar of the file. The last choice is where the next file starts; a search result, Find and an empty file go to the text. Images open by themselves: `files.read` gives their bytes (`kind: 'image'`, up to 25 MB), and a double click, Ctrl and the wheel, or a pinch bring them closer.

`state/markdown.ts` splits the file with `marked` and `Markdown.tsx` builds elements from it. HTML goes through a list of allowed tags without attributes, links and images only reach files of the worktree, and an image of the web stays a link, since loading it tells its server who reads the file. When the file changes on disk, the blocks that were not there light up at their side once (`.fresh`).

## Folders of projects

Projects can be grouped in the sidebar. A folder is only a name that its projects share (`Project.folder`), so nothing moves on disk: it starts with "New folder…" in the menu of a project, and goes away with its last one. Dropping a project on a folder puts it last there; dropping it on another project puts it in that place, and in that folder. There are no folders inside folders, and a folder moves with its menu, not by dragging.

`shared/folders.ts` keeps the projects of a folder next to each other in the saved order, so the numbers of the worktree shortcuts follow what is on screen. Which ones are closed is in `ui.closedFolders`. Collapsing all projects closes the folders too.

Checked in a browser on the fake backend, in dark. Not checked: the real app, and Windows.

**Dialogs of glass.** `GlassDialogs` cuts the window out behind an open dialog with `clip-path`, so the dialog shows the glass of the window under a veil of its own (`dialog[data-glass]` in `styles.css`), and no text behind it. `backdrop-filter` left the sharp text in sight under the blur in a transparent window, so the Popover blur setting is gone from Settings; its key stays in the contract, unused. A dialog over another is solid, and so are all with the solid material and with reduced effects. Menus stay solid. The light is on the rim of the top left corner, with a weak one opposite.

Checked in the real app on Linux with glass at 46% over a full terminal, and on the fake backend: dark, light and 125%, a pull request, the palette, a card and the question over it. Not checked: Windows, and a browser page behind a dialog.
