# Front: Stats as cards, and three fixes

You own the front end of Hive and built the Stats view (`docs/prompts/stats-front.md`, `stats-front-2.md`). Read
`AGENTS.md`, `components/Stats.tsx`, `StatsChart.tsx`, `state/stats.ts` and the styles they use before writing. Edit
only `src/renderer/**`.

## 1. Stats: cards first, then the filters

The user finds the view too much like a report. They showed another app's usage page as a reference for the
structure: small cards with an icon, a big figure and a label, then richer cards, then one card per agent. Take the
structure, not the look: it stays Hive's glass, colors and type. Top to bottom:

1. **Header**: "Stats & usage", when it was read, and the refresh button. Rename the sidebar row and the palette
   entry to match if it fits; the shortcut stays.
2. **Activity cards**, three in a row: agents started, time agents worked, pull requests. Below, quietly,
   "Tracking since <date>" from `since`.
3. **Usage cards**, four in a row: total tokens, estimated cost, active days (days with any tokens) and cache share
   (cache read / (input + cache read + cache write)). Never show 100% unless it is exactly that.
4. **Two wider cards**: *daily intensity*, a grid of squares, one per day, brighter with more tokens, with its best
   day named and each day's figures on hover and focus; and *token mix*, one bar split in input, output, cache read
   and cache write, with a legend whose numbers are never cut off.
5. **Agent cards**, two per row, one per agent of `hive.agents.list()`: `AgentMark` and name, its most used model,
   tokens, sessions, cost, and a bar with its share of the tokens. An agent outside `measured` shows its activity and
   says it records no tokens. Pressing a card sets the agent filter, and pressing it again clears it.
6. **The filters**, in one bar: period with the custom range, agent, account, project, model. Then what exists
   below them: the cost chart with day, week and month, the time table, the tables by model, agent, account and
   project, sessions, and pull requests.

The filters sit under the cards but rule the whole page, cards included, so say in the header which period and
filters are applied, with a way to clear them. The agent cards are the exception to the agent filter: they keep
showing every agent, so one can be compared or picked. "No price" and "partial" stay as they are.

Cards reuse the line, radius and wash of `.connections`. At 760x480 they wrap to fewer columns, with no text cut off.

## 2. Text on the accent

The user's accent is `#ffffff`, and `.update` writes `color: white` on `background: var(--accent)`, so it cannot be
read, and `:disabled` fades it further while it updates. Add a variable for text on the accent, computed from the
accent's luminance in `state/appearance.ts` as a pure, tested function, and use it there. While updating, the label
must stay fully readable: show it is busy without fading the text.

Check every other place that puts something on the accent, with white, black, yellow and dark blue accents, in light
and dark: the sidebar and inspector badges, the toggle (its white knob disappears on a white accent), the usage
bars, the sliders, the selection and focus colors, and the chart series.

## 3. Hovers that touch

- `.settings-nav button`: measured 0px between one and the next, so a hover merges with the selected section. Leave a
  small gap. Look for the same in the other lists of buttons (`.side-nav`, the footer, the menus) and fix those that
  have it.
- `.project-footer`: "Add project" has `border-radius: 0` from `.add-project`, so its hover is a square. Round it like
  the rows above it, inset from the line and the edge, with a gap before the settings button, which it touches now.

## Taste and limits

Clean and minimal, close to capy.ai. No gradients, glow, emoji or decorative art. `--t` and `--ease` for motion, and
respect `reduceEffects`. SF Pro through `--ui-font`, tabular figures.

Aggregation stays in pure functions in `state/stats.ts`: test active days, cache share, the intensity levels and the
share per agent. Do not test markup. No new dependencies. Do not edit `src/shared`, `src/main`, `src/preload`,
`src/pty-host`, `e2e`, build config or docs. Do not run git commands that change state. Run `npm run typecheck` and the
renderer tests; the browser and the full check do not work in your sandbox, so skip them, and they will be run for
you. End with a short report.
