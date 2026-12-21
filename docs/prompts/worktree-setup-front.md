# Front: prepare new worktrees

Read `AGENTS.md`, and `WorktreeSetup` and `Project.setup` in `src/shared/contract/models.ts`. Edit only `src/renderer/**` and
`docs/front-notes.md`. No new dependencies, no git commands that change state.

A new worktree has only what Git tracks: no `.env`, no `node_modules`. Now each project can say what to copy and
what to run. Main does both when a worktree is created, also from the Inbox and Automations, and its "Setup"
terminal is already in the layout of the new worktree.

1. "Worktree setup…" in the menu of a Git project opens a dialog with the command (several lines, mono, placeholder
   `npm ci`) and the files to copy, one per line (mono, placeholder `.env*`). One quiet line says that the files come from
   the main checkout, only those Git does not track, and that the command runs in a terminal of each new worktree.
   Save with `projects.update(id, { setup })`: trim, and drop empty lines. On `invalid` keep what was typed and show `message`.
2. The "Create worktree" dialog says in one quiet line what will run and be copied, with a way to that dialog, or
   offers to set it up when there is nothing.
3. Creating takes longer now. The dialog shows that it is working and cannot be sent twice.
4. Starting work from the Inbox opens the agent beside the Setup tab, and the agent's tab is the one in front.

Reuse the dialogs there are. If `ask` cannot hold several lines, extend it, and do not build another one. Both themes,
keyboard, focus. Test the parsing of the list and whatever rule is pure. Done when `npm run typecheck` and the
renderer tests pass. End with a short report.
