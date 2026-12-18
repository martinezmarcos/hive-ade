# Front: the Flow view, last round

Claude ran round two in a browser, in dark glass, light glass and solid, with white, black and yellow accents. The tree
now reads well. These passed, so keep them as they are: departures finish their fade, coming back to the window replays
nothing, ten `git.changed` events cause one read, nothing runs while the view is closed, reduced motion, arrow keys,
and no fading left after a click. The limits of the first brief still apply.

## Drawing

1. **Overlapping lines add up.** `--line` is translucent, so where several siblings share a stretch it gets brighter:
   the trunk of a project with six children is much stronger than that of one with a single child, and gray lines also
   paint over the accent. Draw the gray lines opaque in one `<g>` that carries the opacity, which flattens them, and the
   accent in a second `<g>` above, where a line fades in and out with opacity. Both follow the same geometry, entry,
   departure and dimming.
2. **Lines look 2px thick** where two accents overlap, because a 1px stroke on a whole coordinate covers two half
   pixels. Put horizontal and vertical stretches on half pixels.
3. **The detail does not line up with the name.** It starts 7px to its left for agents and 11px for worktrees. Both
   start at the same x, also at 760x480 and with the amber diamond.
4. **Names are cut with free space beside them** ("Build the checkout su…" at 1100x700, with the next column empty). A
   node without children may use the width up to the right edge.
5. **Hovering commits** paints a band across the whole width, and a box behind the dot. The wash covers only the dots
   and "+N"; the dot changes color and has no box. The subject may still use the free width.

## Motion

**Lines leave their nodes when a second change arrives halfway.** Measured: add an agent, and another 100ms later. A
line's end is up to 27px from its node for a frame. With a single change they stay within 0.1px. React writes the
nodes' `transform` during the render, then reading the widths flushes styles and starts those transitions, and only
later is `d` written. Read first, then write `transform` and `d` together, with nothing read in between.

## Speed

With 10 projects, 130 agents and 182 nodes on the development build, changing agents every 100 to 200ms gives frames of
up to 160ms. Inbox under the same load reaches 108ms, from the left sidebar, which is not part of this task. The rest is
Flow rendering every node on every change. Memoize a node component, with stable handlers, so that only nodes whose
data, place or elapsed time changed render again. Read label widths only for new or changed labels, or after a resize or
a font change.

Also fix the indentation of the `for` loop in the geometry effect. Split `Flow.tsx` if it helps reading: the data hook
in one file and the tree in another.

Run `npm run typecheck` and the renderer tests. End with a short report.
