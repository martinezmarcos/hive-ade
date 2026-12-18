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

**Restarting** swaps the terminal inside its pane (`restartAgent`). Claude Code, Codex and OpenCode 2 go on with the same conversation. Claude's comes from its hooks, OpenCode's is chosen by Hive, and Codex's is read from the file its process keeps open, which only works on Linux. Logins of Codex share `sessions`. Going on under another Codex login was not tried with two real accounts. Antigravity begins a new one.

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

**Transparency belongs to the user.** Do not put a backing behind text to reach a contrast ratio: it turns the glass solid. At low opacity over a bright wallpaper some text falls below 4.5:1, and that is accepted.

Not done: a hundred tabs, a thousand changed files and 2560x1440 were not checked.

**Windows.** Terminals use the console that comes with node-pty (`useConptyDll`), so Windows 10 and 11 get the same one. The PTY host listens on a named pipe. A new terminal is PowerShell 7, or Windows PowerShell, and Hive wraps its prompt to learn the folder (OSC 9;9), because Windows does not say where another process is. `command.ts` starts what npm installs as `.cmd` without cmd.exe, which would cut and expand the arguments. Claude Code runs Hive's hooks with the Bash of Git for Windows. The conversation of Codex is the one started in that folder since the terminal was, and is left alone when there are several. The window is solid there. An update of Hive ends the running terminals, which come back like after a restart of the computer.

**AppImage.** Its files are a disk that goes away with the window, so the PTY host starts the AppImage again to get its own (`hostCommand`). Its variables are kept out of the terminals (`cleanEnv`). 

**Updates.** A push to `main` with a new version in `package.json` publishes a release (`release.yml`). Hive looks for it at the start and every four hours, and shows a button in the title bar: one press downloads it, installs it and opens Hive again. electron-updater finds, downloads and checks the file against the sum in the release. `installer.ts` replaces the AppImage, or asks for the password and calls pacman. On Windows the installer does it, and has to end the running terminals, which come back with their text. `e2e/update.test.ts` updates a real copy to a version 9.9.9.

## Stats model filter

`ActivityRow` and `PullRequestStat` lack model attribution. To report agents started, time working and pull requests for a selected model, Stats needs model attribution on those records from main. The renderer shows those figures as unavailable while a model is selected.

## Flow

- Add a configurable `flow.open` command to KEYBINDINGS.
- Expose subagents with stable IDs, parent agent or subagent ID, name, state, start and end times (and state-change time), plus snapshot and change events.
- Expose agent messages or handoffs with stable IDs, sender, receiver and timestamp, including live events.
- Provide a Git log range for commits reachable from the checkout but absent from its upstream or the primary checkout. The current primary ahead count and ordinary log cannot identify the exact set in histories with merges.

### Flow redesign

Activity now supplies nested agents, turn steps, output, durations, questions and failures. Flow uses these directly, with no demo fixture or terminal-agent inference. Flow uses the pull request snapshot and changed event, joining by project and branch. Running steps show the command or live output supplied by the activity service. Full logs refresh while open. Separate file-change history remains unavailable. Commit and message visualization are retired for the approved design.

The renderer uses measured card heights, an interruptible spring and view-width responsive layout. The repository seal is shared with the sidebar. Browser screenshots and interaction checks remain to be run outside the sandbox.
