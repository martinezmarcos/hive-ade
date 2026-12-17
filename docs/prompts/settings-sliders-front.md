# Front: settings sliders that look like Hive

You own the front end of Hive. Read `AGENTS.md`, `src/renderer/src/components/settings/Fields.tsx`,
`src/renderer/src/components/Choice.tsx` and the `.settings` rules in `src/renderer/src/styles.css` before writing.
Edit only `src/renderer/**`. Work on the fake backend (`npm run dev:web`, Settings with Ctrl+,).

The user finds the sliders in Settings (Appearance: tint hue, tint saturation, surface opacity, panel opacity,
popover blur, interface font size; and any in Terminal) generic: they are native `input type=range` with
`accent-color`, so they look like the browser, not like Hive. Redesign them a little.

## Taste

The user has corrected these already. Do not bring them back.

- Clean and minimal, close to capy.ai. Transparent glass over their wallpaper. No gradients for decoration,
  glow, emoji or decorative art. SF Pro through `--ui-font`.
- Motion is quick and coordinated: `--t` and `--ease`. Respect `reduceEffects`.
- Colors, opacity and sizes come from the CSS variables that `Settings` feeds. Must read well in dark glass,
  light glass and solid.
- Siblings first: the slider should feel like the same family as `Toggle`, `Choice` and the inputs next to it
  (same height, radius, line and wash colors).

## Ideas, pick what works

- A thin track with the filled part in the accent and a small, flat thumb that grows slightly on hover and
  drag. Or a filled bar the height of the other controls, with the value written inside, dragged directly.
- The value can be edited by typing (click the number), and arrow keys keep working.
- Tint hue may show the hue it picks on its track, since that track *is* the information. Nothing else gets
  a colored track.
- Show the default on the track as a small tick if it is cheap and quiet.

## Keep

- It stays an accessible range control: keyboard, `aria-label`, screen readers. Prefer styling the native
  input (`::-webkit-slider-*`, the fill via a CSS variable) over a rebuilt widget unless that clearly wins.
- The save behaviour in `Field` does not change: preview while dragging with the slider key, flush on pointer
  up and blur. Fast changes must not jump back.
- Works at 760x480. Reset button stays first so the control does not move under the pointer.

No new dependencies. Do not edit `src/shared`, `src/main`, `src/preload`, `src/pty-host`, `e2e`, build config or
docs. Do not run git commands that change state. Run `npm run typecheck` and the renderer tests. End with a
short report of what you chose and why.
