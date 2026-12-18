# Front: the Flow view

You own the front end of Hive. Read `AGENTS.md`, `docs/front-notes.md`, `src/shared/contract/models.ts` and `api.ts`,
`components/glide.ts`, `components/Stats.tsx`, `state/view.ts`, `state/snapshot.ts` and the "Shared motion" part of
`styles.css` before writing. Edit `src/renderer/**`, plus your requests in `docs/front-notes.md`. Work on the fake
backend (`npm run dev:web`).

The user runs several agents at once and wants to see, at a glance, who is working, on what, what came out of it
(commits, pull requests) and how the work passes from one agent to another. This is a view to look at, not a tool to
operate. What matters is how it looks and moves: minimal, calm and very smooth. When in doubt, remove something.

## The idea

A quiet tree drawn with hairlines, read from left to right:

    project ── worktree ─┬─ agent ── subagents
                         └─ commits ── pull request

- Nodes are not cards. A node is a mark or a dot, a name, and at most one faint line of detail. No boxes, borders,
  shadows or backgrounds at rest; a soft `--wash` on hover is enough.
- Lines are 1px in `--line`, with soft curves. A line on the path of a working agent takes `--accent-ink`.
- Space and alignment do the grouping. Columns line up across projects. No legend, minimap, toolbar, grid or labels
  on the lines: if something needs explaining, simplify it.
- The layout is fixed and predictable: the same data always gives the same picture. No physics, no free canvas, no
  dragging nodes. It fits the width and scrolls down.
- Worktrees with a live agent come first. The rest fold into one faint line per project ("4 quiet"), which opens.

## Build this

1. **A new `View`, `flow`**, opened from a "Flow" row in the left sidebar and from the palette. Load it when first
   opened, like Stats. If `KEYBINDINGS` has no command for it, request one in `docs/front-notes.md`.
2. **Agents**: `AgentMark`, title, state with the existing `.dot`, and the time in that state. Plain shells do not
   appear. `needs-input` is the one thing that should catch the eye from across the room, in `--amber`.
3. **Commits**: small dots on a line leaving the worktree, newest last, at most 8 and then "+N". The subject shows on
   hover and focus. For a secondary worktree, take the commits that are missing from the primary's log; for the
   primary, the ones ahead of its upstream. They belong to the worktree: never credit one to an agent.
4. **Pull requests**: from `stats.pullRequests`, opened with `hive.system.openExternal`. They only carry a
   `projectId`, so hang recent ones from the project. Do not guess their branch or state.
5. **Automations**: when a run has the agent's `terminalId`, the agent's detail says which automation started it.
6. **Focus**: hovering or focusing a node keeps its path at full strength and fades everything else. Pressing an agent
   opens its worktree and tab; pressing a worktree opens it. Arrow keys follow the tree, Enter opens.
7. **Empty state**: one short line when no agent is open.

Subscribe before fetching. Refetch a worktree's commits on its `git.changed`, grouped so that a burst causes one
update, and only while the view is open.

## Subagents and messages

The contract has neither today, and the view has to be designed for them:

- In `state/flow.ts`, let an agent node have children and let the graph carry messages (`from`, `to`, `at`).
- Draw them from a small fixture that only `dev:web` can load. It must never reach the packaged app or be mixed with
  real data. With the real backend, agents simply have no children.
- In `docs/front-notes.md`, request what main would need to send: subagents with parent, name, state, start and end;
  messages or handoffs between agents; and the worktree, branch and state of each pull request.

## Motion

Motion carries the information: each movement means that something happened. Nothing moves just to look alive.

| What happens | What is seen |
|---|---|
| The view opens | Lines draw from left to right and nodes fade in as their line arrives. Once, 0.7 s in all |
| An agent or subagent starts | Its line grows out of its parent, then the node fades in at the end |
| An agent is working | The existing `work-pulse` on its dot. It is the only endless animation |
| A message or handoff | One small dot travels along the line, once, and the receiver brightens for a moment |
| A commit lands | Its dot appears at the end of the line and the others slide to make room |
| An agent finishes | The accent drains from its line back to `--line`, and the dot becomes its outline |
| An agent needs the user | Its dot turns amber and its path stays lit. No shaking or blinking |
| Something leaves | It fades, its line retracts to the parent, and then the gap closes |

- Use `--t` and `--ease` for everything except drawing a line and a traveling dot, which may take up to 0.7 s.
- Lines stay attached to their nodes in every frame, also when a second change arrives halfway. Changes continue from
  where things are: no jumps and no restarts.
- Updates that arrive together move together. Never queue a backlog of animations: after a burst, or when the window
  comes back, go straight to the present.
- Animate `transform`, `opacity` and the SVG stroke. No React render per frame, and nothing running while the view is
  closed or the window is hidden. Aim for a steady 60 fps with 10 projects, 30 agents and 100 subagents.
- With `reduceEffects` or reduced motion, states change in place and everything stays understandable.

## Taste

- Clean and minimal, close to capy.ai. Transparent glass over the user's wallpaper. No glow, gradients, particles,
  emoji or decorative art, no hexagons or bees, no big headings, nothing entering from the bottom.
- SF Pro through `--ui-font`, tabular figures, existing palette variables only. State never depends on color alone.
- Reuse `view`, `view-head`, `ScrollArea`, `AgentMark`, `LoadNote` and `useGlide` where they fit. It must look like a
  sibling of Inbox and Stats, in dark glass, light glass and solid, with white, black and yellow accents.
- At 760x480 it stays readable: names shorten and details go before the structure does.

## Limits and handover

Building the graph and its layout are pure functions in `state/flow.ts`. Test them: same input, same layout; nodes
never overlap; order and folding of quiet worktrees; commits of secondary and primary worktrees; missing data. Do not
test markup.

No new dependencies. Do not edit `src/shared`, `src/main`, `src/preload`, `src/pty-host`, `e2e` or build config. Do
not run git commands that change state. Run `npm run typecheck` and the renderer tests.

If you have a browser, look at 1440x900 and 760x480, record the motion, and fix what feels abrupt or busy. If not, say
that the motion has not been seen. Before finishing, remove one thing the view does not need. End with a short report.
