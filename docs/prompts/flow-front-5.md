# Front: redesign of the Flow view

The design is approved. Read all of `/home/lev/flow-handoff/PROMPT.md` and the source of
`/home/lev/flow-handoff/reference.html` first, and look at the two PNGs there. The reference wins over
the pictures, and PROMPT.md wins over the reference. Everything in PROMPT.md is required; this file only
adds what is specific to this repo. Work in `src/renderer/**` and `docs/front-notes.md` only. The back is
done: do not change `src/main` or `src/shared`.

## Data: use only this

`hive.activity` (types in `src/shared/contract/models.ts`, `AgentActivity`):
- Subscribe to `activity.changed`, then `watch()`, and call `unwatch()` when the view closes. Every event carries the whole list.
- It is the source of agents for Flow, not `terminal.agent`: it also has agents typed into a plain shell. `parentId` links a subagent to its parent, which may itself be a subagent.
- `steps` are those of the current turn, with real times and the last 6 lines. `more` means `log(activityId, stepId)` has all of them.
- `next` is what the agent itself listed as to do. It is usually empty: then show no pending steps. Never invent any.
- The output of a command arrives when it ends. Until then `lines` holds the command. Do not simulate output.
- `question`: when `answerable`, show the options as buttons and call `answer(id, question.id, index)`. Disable them while it is sent, and show a `HiveError` in place. Otherwise show the text and one button, "Answer in terminal". `needs-input` with no `question` is a permission prompt: only "Open terminal".
- `failure`: the failed state of PROMPT.md, with the reason as subtitle. A failed step uses the cross too, but does not make the agent failed.
- The running step's time counts from `startedAt`. Use one timer, and only while something works.
- Subtitle of a card: the title of the step that is working; "Needs your input"; "Done"; the failure; "Idle". Never a bare "Working" if there is a step.

Branches come from `projects.worktrees` as now. Pull requests are only those in `stats.pullRequests`; their
branch and state do not exist in the contract, so show "PR 42" alone, it opens the link, and it does not
expand. Quiet branches stay folded as "N quiet". Remove commits, messages and the demo fixture
(`flowCommits.ts`, `flowFixture.ts`, `flowDemo`) if nothing else uses them.

An open card needs a way to its terminal: a quiet "Open terminal" button at the end of the body (`showSession`).

## Decisions already made

- Font: keep the app's own (`--ui-font`, `--mono` or whatever the app uses for code). Do not add Figtree. Sizes as in PROMPT.md, in proportion to the user's font size setting if the app does so.
- The PROMPT.md colors become `--flow-*` tokens scoped to `.flow`, one set for dark and one for `.app.light`. The app's window can be translucent; Flow's own background is opaque and matte.
- No accent color anywhere in Flow. No new dependencies: write the spring yourself, as the reference does.
- Motion: one `requestAnimationFrame` loop that writes positions, sizes and lines to the DOM together, outside React state. It stops when everything is at rest and no visible agent works, stops while the window is hidden, and starts again on any change. Opening the view must not animate from nothing every time the window comes back.
- `prefers-reduced-motion` and the app's own `reduceEffects` setting both mean immediate changes.
- Align each parent with its first child (the reference centers them).
- On narrow widths use the width of the view, not of the window: the sidebar takes space.

## Identity layer: after the base works, in this order

1. The thread enters the card. The connection that reaches an open card goes on inside and becomes the line that joins its steps: one stroke, same width and tone, no gap at the border or behind the icons' background.
2. The thread delivers the result. When an agent goes from working to done while the view is open, the running stroke reaches the card and turns into its check, as one movement under 700 ms, once. Not for agents already done when the view opens, and never replayed by a re-render, a filter or a fold. If the state changes midway, it continues from where it is. This is the most careful moment of the view.
3. A seal per repo: a 4x4 symmetric grid, single tone, drawn from a hash of the project's name. Pure function with a test. Next to the repo's name in Flow and in the sidebar's project list.
4. The agent's logo (`AgentMark`) in a single tone, small, next to the title, weaker than the state icon.

## Tests and cases

Unit tests for what can break: building the tree from activities (a subagent of a subagent, one whose parent
is missing, a terminal in a removed worktree), filters, the order of the bar with more than 6 agents, layout
(no overlaps with cards of different heights, first child alignment), the seal, and the spring keeping its
velocity when retargeted.

Must hold: an update every second keeps focus, scroll, open steps and the text selected by the user. Fast
repeated opening, closing and filtering causes no jumps. `title` and output are rendered as text. No
horizontal scroll at 390 px. The bar never covers the last card. One `role="status"` that speaks only when an
agent starts needing an answer, finishes or fails, not on every step.

The fake backend has the sample agents with live steps, a question, a done agent and subagents.

## Hand over

Run `npm run typecheck` and the renderer's tests. Git, PTY and browser tests do not work in your sandbox; I
run those outside. End with: what you built, what differs from the reference and why, and what you could not check.
