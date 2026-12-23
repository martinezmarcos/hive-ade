# Front: harnesses

A harness is a role for Claude Code: instructions, a model, whether it may edit, and commands that have to pass before it is done. The user makes one, often from a preset, and then
opens agents with it. Read `Harness`, `HarnessInput`, `HarnessChecks` and `TerminalInfo.harness` / `checks` in `src/shared/contract/models.ts`, `harnesses.ts` (`HARNESS_PRESETS`,
`MAX_INSTRUCTIONS`), and `harnesses.*`, `harnesses.changed` and `CreateTerminal.harnessId` in `api.ts`. The fake backend has one harness, QA Analyst, for acme-shop, whose checks run and
pass when its agent gets a message. Only `src/renderer/**` and `docs/front-notes.md`. No new dependencies. Do not commit.

## 1. The view

- "Harnesses" in the sidebar, under Automations, with its shortcut `harnesses.open` (in `KEYBINDINGS` already), and in the palette. Build it like the Automations view: same header, list, form, loading and failure.
- The list: name, description, its project or "Every project", "Read only" when it cannot edit, and how many checks it has. Each one can be opened in the active worktree, edited, duplicated and removed (asks once).
  One whose project is gone from Hive says so, and can be edited.
- "New harness" shows the presets first, as a short list with name and description, and "Start empty". Choosing one fills the form, and nothing is saved until "Create". With no harness yet, the
  presets are the empty state of the view.
- The form: name, description, project ("Every project" is null), instructions (a tall text area, with a counter only when it nears `MAX_INSTRUCTIONS`), model ("The usual one" is null; `opus`, `sonnet`,
  `haiku`, `fable`, or another id typed in), "Can edit files", checks (several lines, monospace) and retries 0 to 5, shown only with checks.
- What the form has to say, short, beside its field: without editing, "It can still run commands, and those can write files."; checks, "One command per line. They run in the worktree when a turn changed files."; checks with
  every project, "They run in every project you open it in."; retries 0, "It only tells you."; editing one, "Open agents keep the old version until they start again."
- Failures show the message of the error by the form and keep what was typed. `conflict` on remove shows its message.

## 2. Opening one

- Wherever the user picks an agent for a new tab or split, the harnesses that fit the project of that worktree (its own and those for every project) come after the agents, in a group "Harnesses", with the mark of Claude
  Code and their name. Also in the palette: "New QA Analyst". They are not offered when Claude Code is not installed or is turned off in settings. Nothing changes for a user who has none.
- They go through the same path as an agent, with `agentId: 'claude'` and `harnessId`. An account chosen in the menu applies to them too. Opening one with a different agent or account to go on with a conversation
  stays as it is: Hive brings the harness.

## 3. While it works

- The pane header and the agent's row in the sidebar say the harness, where today they say Claude Code, with "Claude Code" still in the title.
- `checks`: while `running`, "Running checks" in place of "Working"; after, a quiet "Checks passed" or a visible "Checks failed", in words and not by color alone. Nothing when it is missing. In narrow places an icon with a title and a name for screen readers.

Both themes, 390 to 1600 px, keyboard (Escape goes back from the form, asking when something was typed), reduced motion. Existing controls and tokens. Rules (which harnesses fit, the draft, the label of the checks)
in pure functions with tests. Update the front notes. Done when `npm run typecheck` and the renderer tests pass. Report decisions and what you could not verify.
