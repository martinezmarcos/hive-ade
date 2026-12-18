# Front: Flow now has live output, next steps and pull requests

The contract grew after `flow-front-5.md`. Where the two differ, this one wins. Same area, same rules.

## Live output

The `lines` of a working step now change every second with what the command printed so far (Claude on Linux).
Before it prints, and for Codex, they are still the command, which starts with `$ `. Append without moving
what the user reads: keep the block's height from jumping on every line, do not animate lines that were already
there, and keep selected text. `log()` also works on a running step: an open full log should refresh while it
runs and stay at the end only if the user was at the end.

## Next steps

`next` now often has items. Show them after the current step as pending: small dimmed circle, dimmed title, not
expandable, no time. The thread goes on through them. With more than 5, show 5 and "+N more". They are the
agent's own list, so do not try to match them with steps.

## Pull requests

`hive.pulls` (`PullRequest`, `PullsState`): subscribe to `pulls.changed`, then `list()`, and call `list()` again
every minute while the view is open and visible. It replaces `stats.pullRequests` in Flow.
- A pull request whose `branch` is one of the project's worktrees is the same thing as that branch: one node, not
  two. Keep the branch's name as the title, "PR 42" and its state as the subtitle, and the agents under it.
- The others are nodes of their own: title "PR 42", with the state as subtitle.
- Subtitle, the first that applies: "Merged", "Closed", "Draft", "Checks failed", "Changes requested",
  "Checks running", "Waiting for review" (`required`), "Ready to merge" (`approved`), "Open".
- They expand like the other cards: the PR's title, its branch, checks and review in plain words, and a quiet
  "Open on GitHub" button. No merge button.
- Merged and closed ones without agents fold into the "N quiet" group.
- `error` shows as the view's usual load note. Whatever is known stays.

Add tests for joining a pull request with its branch and for the subtitle's order. The fake backend has three
pull requests, one of them on an existing branch.
