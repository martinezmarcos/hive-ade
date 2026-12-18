# Front: the Flow view, second round

Claude ran the view in a browser. `npm run check` passes outside your sandbox, and the structure is right. The drawing
and some of the motion are not there yet. The first brief (`docs/prompts/flow-front.md`) and its limits still apply.

## Drawing

Seen at 1440x900: each line is a short squiggle floating between two wide empty columns, because it starts at the end
of the column and not at the name. The state dot is also alone at the far right of the column.

1. **Lines join names.** A line starts about 10px after the end of its parent's text and ends just before the child's
   mark. Measure the text widths once per change, in one batch of reads, never per frame and never in a hover.
2. **Parents align with their first child**, not with the middle of their children. Project, first worktree and first
   agent then sit on one straight hairline, siblings curve down from a shared junction, and a new agent at the end
   moves nothing above it. Junctions line up per column.
3. **The state dot goes before the agent's mark**, as in the left sidebar.
4. **Commits sit 16px apart** from the start of their column, joined to the worktree's line, instead of spreading over
   the whole column. "+N" goes after them.
5. **The subject** of a commit shows as one faint line under the dots, inside the node's own height, without a box or
   background. Drop the `title` that repeats it.
6. **A primary worktree is named by its branch** ("main"), with no detail. Today the project's name shows twice.
7. Pull requests: only those from the last 7 days, at most 3. Pass `now` in, so `buildFlow` stays pure.

## Motion

1. **Coming back to the window replays the whole opening** (measured: 14 lines and 17 nodes start again). Removing
   `animation: none` restarts CSS animations. Only nodes that enter while the view is visible may have an entry
   animation, and what changed while hidden must appear in place, with no transition either.
2. **Departures.** If a second change arrives while something leaves, the code shows the new layout at once, so what is
   leaving vanishes halfway. Each departing node must finish its own fade and retraction; the gap closes once, after the
   last one. Meanwhile nodes that stay keep receiving their new state and name.
3. **The opening happens once.** Commits and stats arrive a moment later and would enter on their own. Hold the first
   drawing until both have answered, or 300ms at most.
4. **Messages.** `receiving` and the dot have delays meant for the opening (0.7s and 1.25s). A message that arrives
   later starts at once, and the receiver brightens when the dot arrives. A message is shown once, never again after a
   render, a return to the window or reopening the view.
5. A commit dot has two fades, `useGlide` and `flow-arrive`. Keep the one in `useGlide`.

## Behaviour

1. **A mouse click leaves the rest of the tree faded**, since the pressed node keeps the focus (measured: 16 nodes after
   pressing "1 quiet"). Only `:focus-visible` counts as focus here.
2. Up and down go to the nearest node in the same column, also across parents. Today they stop at the last sibling.
3. Hovering must not render every node. Memoize nodes and lines, or set the path's classes without React.

## Data

1. **`readLog` reads whole histories.** In a repository with 50,000 commits that is 500 calls on every change. Read at
   most 100 commits of a worktree and 500 of the primary, with one call each. When the primary's 500 are full, commits
   older than its oldest one cannot be told apart, so leave them out. Keep that rule in `worktreeCommits`, and test it.
2. Only read worktrees that are drawn: those with an agent, and quiet ones once opened. Read the primary when one of its
   project's worktrees needs it.
3. One worktree that fails must not hide the commits of the others.
4. In `api.ts`, `flowDemo` depends on port 5199. `import.meta.env.DEV && !window.hiveBridge` is enough.

Run `npm run typecheck` and the renderer tests, and update the tests for the new layout. The browser is not available
in your sandbox: Claude will look at it and record the motion. End with a short report.
