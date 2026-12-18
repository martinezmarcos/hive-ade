# Front: Flow becomes a bento with the worktree graph as one tile

The user chose this design over the tree of cards. `docs/prompts/flow-bento-reference.html` is the picture (static, 1440x832, sample
text). Open it as source: sizes, spacing and type are in its inline styles. Build it with real data in `src/renderer`, replacing the
current Flow view. Keep all the data code that works: watching, first fetch, pulls refresh, announcements, load errors with Retry, live
output that keeps focus and selection (`FlowOutput`), full log, answering a question, opening the terminal. Delete what the new view
leaves unused (tree layout, springs, bottom bar and its filters, their styles and tests). The sidebar already shows folders again;
`RepoSeal` is gone on purpose. Do not touch `src/shared`, `src/main` or other views.

## Layout
- No visible "Flow" title: the tiles start at the top of the view. Keep a visually hidden `h1`.
- Left tile, Worktrees: projects, and under each its worktrees joined by one unbroken rail with a curve into each. A row has the branch and
  one line about its most important agent or pull request. In the header, counts by state with a text alternative. Worktrees with nothing
  going on, and ended pull requests, fold into "N quiet" per project, a button that opens them in place. Pull requests with no local
  worktree are rows too. The tile scrolls on its own.
- Choosing a row (a real button, `aria-current`) fills the other tiles:
  - Main tile: project / branch, changed lines, state and time, the agent's title, its steps, the running step's output, Open terminal, and
    Full log only where `more`. Finished steps open to show their output. Several agents in the worktree: a small row of buttons to switch.
    Failed: the reason. Its own question, with the answer buttons, is shown here.
  - Next (`next`) and Subagents (children by `parentId`, nested ones too; choosing one shows it in the main tile with a way back).
  - Changes of the worktree: files, added and removed lines, with a thin bar of their share. Ahead and behind only if the contract gives them cheaply.
  - Needs you: questions of the OTHER worktrees, oldest first, answerable there; the branch name selects that worktree.
  - Pull requests of all projects, open ones first. Each opens on GitHub.
- **A tile with nothing to show is not drawn, and its neighbours take the room.** Never an empty box or a hole. A worktree with no agent
  shows its branch, pull request and changes in the main tile, and "Nothing running".
- First choice: a question, then a working agent, then the latest activity. Once the user chooses, never move the choice by itself, unless
  what they chose is gone.
- Width of the view, not the window: from about 1080 px three columns as in the picture; from about 700 two (graph, then the rest);
  below that one column ordered Needs you, main, worktrees, rest. The view scrolls when short; no horizontal scroll.

## Colour
Neutral surfaces as now, plus these, used only for state, as variables:
| | dark | light |
|---|---|---|
| working | #5cc9b5 | #0f766e |
| needs you | #f08cb0 | #b0275f |
| pull request | #b3a1f7 | #6a45c9 |
| added | #8fce7e | #2f7d32 |
| removed, failed | #ee8a80 | #c0362c |
Idle and done stay grey. No light blue or orange in this view. State is never colour alone: shape and words too. Text at 4.5:1 or
better in both themes; adjust the light values if one falls short, and say so. Radii 12 and 8, gap 12, SF Pro as in the app, click areas
of 44 px, visible focus.

## Motion
Quick and small: content of the tiles cross-fades on a new choice (about 120 ms), a working dot may pulse gently. Nothing with reduced motion.

## Done when
Typecheck and the renderer tests pass. Add tests for: first choice and keeping the user's choice; which tiles are drawn for each kind of data;
grouping of quiet worktrees; order of questions. Update the Flow section of `docs/front-notes.md`. End with what you changed and what you could not check.
