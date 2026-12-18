# Front: the Stats view

You own the front end of Hive. Read `AGENTS.md`, then `StatsState` and the types above it in
`src/shared/contract/models.ts`, `stats` in `src/shared/contract/api.ts`, `fakeStats` in `src/shared/fake/data.ts`,
and the Inbox, Automations and Accounts views before writing. Edit only `src/renderer/**`. Work on the fake backend
(`npm run dev:web`).

The user wants to see how many tokens their agents spend across every account, with an estimated cost: a mix of
ccusage (daily, monthly and per-session tables by model, with cost) and Orca's stats (agents started, time they
worked, pull requests opened). The main process now reads Claude Code's and Codex's logs and keeps the totals
after the logs are deleted. Costs are US dollars at API prices, so they are an estimate, not a bill: say so once,
quietly.

## Build this

1. **A sixth `View`, `stats`.** Opened by `stats.open` (Ctrl+Shift+S, already in `KEYBINDINGS`), the palette, and a
   "Stats" row in the left sidebar under Accounts. First fetch plus `stats.changed`, subscribe before fetching.
   While `status` is `scanning`, show `progress` quietly; totals already shown keep growing.
2. **Period.** Today, 7 days, 30 days, this month, all time. Remember it while Hive is open. Filters: account (by
   `accountId`, with `null` shown as "Outside Hive"), project (`projectId`, `null` as "Other folders"), provider.
3. **At the top, a few figures**: estimated cost, tokens, agents started, time working, pull requests. Compare with
   the period before only if it reads clearly.
4. **A chart of cost per day** over the period, stacked or split by model, account or project (one control).
   Draw it yourself with SVG or CSS: no new dependencies. Hover shows the day's numbers.
5. **Tables**, like ccusage: by model, by account, by project, and sessions (`sessions`: folder or project, branch,
   model, when, tokens, cost). Token columns: input, output, cache read, cache write, total. Numbers right-aligned,
   tabular, short (1.2M, $3.40). Sortable by cost.
6. **Pull requests**: the list of `pullRequests` in the period, each opening its URL with `hive.system.openExternal`.
7. Models in `unpriced` show "no price" instead of $0.
8. Empty state for a period with nothing.

Aggregation is pure functions in a state file, tested next to the other renderer tests (sums per period and
filter, day bucketing at local midnight, short number formatting). Do not test markup.

## Taste

The user has corrected these already. Do not bring them back.

- Clean and minimal, close to capy.ai. Transparent glass over their wallpaper. No decorative art, gradients, glow
  or emoji, no big headings, no explanations that repeat the label.
- SF Pro through `--ui-font`; numbers with tabular figures. Chart colors from the accent and the existing palette
  variables, readable in dark glass, light glass and solid.
- Motion is quick and coordinated: `--t` and `--ease`, nothing entering from the bottom. Respect `reduceEffects`.
- Reuse what exists: `view`, `view-head`, `view-column`, `connections`, `Choice`, `Toggle`, `Menu`, `ScrollArea`,
  `Tool`, `AgentMark`. It must look like a sibling of Inbox, Automations and Accounts, and work at 760x480.

No new dependencies. Do not edit `src/shared`, `src/main`, `src/preload`, `src/pty-host`, `e2e`, build config or
docs. If the contract lacks something, write it in `docs/front-notes.md` and build with what exists. Do not run git
commands that change state. Run `npm run typecheck` and the renderer tests. End with a short report.
