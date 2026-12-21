# Front: open and merge pull requests

Read `AGENTS.md`, `Pull*` and `MergeMethod` in `src/shared/contract/models.ts`, and `pulls` in `api.ts`. Edit only
`src/renderer/**` and `docs/front-notes.md`. No new dependencies, no git commands that change state.

1. **Create.** "Create pull request" in Source Control and in the header of Review, when the worktree is on a branch that has
   no open one. A dialog filled by `pulls.suggest`: title, body, base (remote branches of `git.branches`, without
   `origin/`), draft. It says that the branch will be published, and with uncommitted changes, how many files
   stay out. Creating takes seconds: show it, and never send it twice. An error keeps what was typed.
2. **See.** When the branch has one, the same place shows its number, state and checks, and opens a small panel from
   `pulls.detail`: title, link, every check with its state and link, lines, and what stops the merge. While a check runs or
   `merge` is `unknown`, ask again every 15 s, only while the panel is visible. Flow's tile of pull requests opens it too.
3. **Merge.** Only in that panel, with the method (those in `methods`, remember the last one per project). It asks once
   more and names the number, the title, the method and the base. The button is never the default focus, and waits while
   `merge` is not `ready`, with the reason. With checks that fail but are not required (`ready` and a failing check), the
   question says so. It sends the `head` that was on screen. On `conflict` read the detail again and show `message`.
   Afterwards offer to remove the worktree, through the existing `removeTree` and its questions.

Titles and check names are written by others: text, never markup. Both themes, 760 to 2560 px, keyboard, focus kept on
live updates. Put the rules (when it can merge and why not, what the button shows) in pure functions with tests.
Done when `npm run typecheck` and the renderer tests pass. End with a short report.
