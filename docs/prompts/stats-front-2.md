# Front: Stats, second pass

You built the Stats view (`docs/prompts/stats-front.md`); its work is in this tree. Read the updated `StatsState`
and the types above it in `src/shared/contract/models.ts`, and `fakeStats`, before writing. Edit only
`src/renderer/**`. Work on the fake backend (`npm run dev:web`).

## What changed in main

- Main no longer reads the logs every minute. It reads them when Hive starts, and when `hive.stats.refresh()` is
  called. Nothing else updates the tokens.
- OpenCode is counted too: `provider` is now an `AgentId` (`claude`, `codex`, `opencode`). `measured` lists the agents
  Hive reads tokens for. Antigravity records no tokens anywhere, so it only has activity (agents started, time
  working).
- `sessions` holds every session now, not the last 300.

## What the user asked for

"It has to cover everything": tokens and estimated cost per day, week and month; by agent (Claude, Codex, OpenCode,
Antigravity…); the total across all of them or for a specific one; and by date.

1. **Refresh.** Call `hive.stats.refresh()` every time the view opens, and keep the refresh button. Show when the
   data was read (`updatedAt`) quietly next to it, and that a read is under way.
2. **Dates.** Keep the presets (today, 7 days, 30 days, this month, all time) and add a custom range: from and to,
   both days included, local midnight. Remember both while Hive is open.
3. **Grouping by time.** Day, week (starting Monday) or month, one control. It sets the chart's bars and a time
   table like ccusage's daily, weekly and monthly reports: one row per day, week or month, with input, output,
   cache read, cache write, total tokens and cost, and a total row. Show the time table first among the tables.
4. **Filters.** Agent (every agent from `hive.agents.list()`, with its `AgentMark`), account, project and model. Each
   has "All", and every figure, the chart and every table follow all of them. An agent outside `measured` shows its
   activity and says once, quietly, that it records no tokens.
5. **Totals.** The figures at the top are the total for the period and filters. The "by agent" split must exist in
   the chart and the tables too, next to model, account and project.

Keep everything else as it is and keep the taste rules of the first brief. The aggregation stays in pure functions
in `state/stats.ts`, with tests for the week and month buckets (week starts Monday, local time), the custom range
edges, and each filter. Update the existing tests for the new contract. Do not test markup.

No new dependencies. Do not edit `src/shared`, `src/main`, `src/preload`, `src/pty-host`, `e2e`, build config or
docs. If the contract lacks something, write it in `docs/front-notes.md` and build with what exists. Do not run git
commands that change state. Run `npm run typecheck` and the renderer tests. End with a short report.
