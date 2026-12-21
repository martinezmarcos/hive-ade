# Front: review what an agent did, and send it comments

You own the front end of Hive. Read `AGENTS.md` first, then `Review*` and `DiffSource` in
`src/shared/contract/models.ts`, and `review` in `api.ts`. Edit only `src/renderer/**` and `docs/front-notes.md`.
The back is written at the same time, so build against the fake (`npm run dev:web`). No new dependencies.
Do not run git commands that change state.

Why: Hive starts many agents well, but to correct one the user goes to its terminal and describes by hand the
file and the line. This closes that loop: see everything the worktree changed, comment on lines, send it all.

## 1. The Review tab

- A new pane content, `{ kind: 'review' }`. One per worktree, which is shown again if it exists. `PaneContent`
  without a `path` breaks some types in `Pane`, `Tabs`, `Explorer` and `tree`: fix those first.
- Opens with the `review.open` shortcut, the palette, and a "Review" button in Source Control.
- Header: the base in a picker (`git.branches`, plus "Automatic", which is null), commits, files, lines added and
  removed, and "Send to agent" with the number of comments.
- Below, all the files in one scroll, each one foldable with its path, status and counts, and a narrow list
  of files to jump with when there is room. The diff of each is `git.diff(id, path, { type: 'since', hash: from })`.
  Build an editor only for files near the screen and destroy it far away: a review can have 300 files. Keep
  the height of what is not built, so the scroll does not jump. Files with over 800 changed lines, deleted
  and binary ones start folded.
- Reuse the options of `DiffView`: inline or side by side, whitespace, folding what is unchanged.
- It follows live changes (`git.changed`, `files.changed`, `review.changed`; subscribe before fetching) without
  losing the scroll, the folds or a comment being typed. A late answer never replaces a newer one.

## 2. Comments

- Hover a line for a "+" in the gutter, drag it for several lines, or select text. Also by keyboard: the
  selection of the editor and a key of CodeMirror's own keymap (`Mod-Alt-m`).
- The box opens under the last line. Mod+Enter saves, Escape cancels, and asks nothing when it is empty.
  Saved ones show in their place, with Edit and Delete.
- Both sides can be commented: `before` is about lines that are gone. `quote` is those lines joined with \n.
- Files change under a comment. A pure function with tests finds where it belongs now: the same lines if they
  still equal `quote`, or else the closest place that does, or else it is outdated. Outdated ones stay at the top
  of their file with their quote. Comments on files that are no longer in the changes get a group of their own.
  Never lose one silently.

## 3. Send to agent

- A small dialog: an optional note, the comments that go, and who gets it. The choices are the agents of this
  worktree (title, logo, state) and "New" for each installed and enabled agent. The default is the one that was
  active last. One that is `working` or `needs-input` is there but cannot be chosen, and says why; that updates live.
  A shell where the user typed an agent (`shellAgent`) can be chosen too.
- `submitted`: the dialog closes and a quiet line says it was sent, with "Show", which goes to the terminal.
- Not `submitted`: go to the terminal and say "The review is in the message box. Press Enter to send it." The
  comments stay, so offer "Clear comments". In the fake, a note with the word "draft" does this.
- A new agent needs a tab: see `adoptTerminal`. On an error keep note and comments, and show `message`.

Look: clean and minimal like the rest, the glass of the app, quick motion, both themes with 4.5:1, 760 px to
2560 px, keyboard and visible focus, reduced motion. Use the components there are (`Picker`, `Menu`, `LoadNote`,
`ScrollArea`). Empty state: "Nothing has changed since <base>." CodeMirror stays out of the first script.
Text of files is never markup.

Done when `npm run typecheck` and the renderer tests pass (`src/main/backend.ts` misses `review` until the back is
merged: ignore that one error). Add a short "Review" section to `docs/front-notes.md`, and end with a short
report: decisions, and what you could not verify.
