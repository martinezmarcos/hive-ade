# Front: glass in every view, and a light theme that can be read

Only `src/renderer/**` and `docs/front-notes.md`. No new dependencies, no new settings. Do not commit.
`e2e/zz-alpha.mjs` is a temporary probe of the back: leave it alone.

What the user said (translated): "I'd like the gloss style to be kept. When I use light mode the letters
look bad. The gloss has to stay in Flow too, because it turns solid; in Stats & usage too."
Gloss is the glass: the desktop showing through the window, as set in Settings > Appearance.

Measured in the real app: Flow paints an opaque background over 67% of the window. Inbox, Accounts and
Stats let the desktop through. The user's desktop is black, with glass, accent white, saturation 0,
panel opacity 0 to 21%, terminal background opacity 0, and surface opacity anywhere from 15% to 72%.

## 1. Flow is glass

- `.flow` has no background of its own. It shows the same glass as Inbox: `.app` plus `.card`.
- Tiles are a light veil over it, as the Stats cards are (`--wash`), with their thin border. Selected rows,
  hovers, buttons and the log are translucent steps of `--ink`, not fixed greys. No `backdrop-filter`.
- The graph hides its lines behind the dots with `--flow-card`. A translucent colour would let the line show
  through, so the lines have to stop before the dots instead. Same for the project ring and the chevron.
- Scrollbar tracks are transparent. `--flow-bg` is also used as text on the primary button, and in
  `::selection`: those need their own opaque colour.
- With material `solid` or reduced effects everything is opaque, through the existing alphas.
- Keep layout, sizes, state colours and shapes, focus rings.

## 2. Stats

It already is translucent. Check that nothing in it paints an opaque area, popovers apart, and that its
cards and Flow's tiles look like the same material.

## 3. Light theme over any desktop

A light surface at 72% over a black desktop is #bbb grey, and at 15% dark text sits on near black.

- In light, with glass, map the surface alpha in `state/appearance.ts` to `0.75 + 0.25 * surfaceOpacity`.
  The slider keeps working over its whole range and still lets the desktop through. Dark stays as it is.
  Popovers (`--modal-alpha`) use the same mapped value in light.
- Darken light's `--muted`, `--faint`, `--green`, `--red`, `--amber`, the `--syn-*` colours and Flow's state
  colours so that each has at least 4.5:1 on the worst case: the light surface at surface opacity 15% and
  panel opacity 0 over a black desktop, with the veil of a card on top. `--ink` needs 7:1. Keep the hues,
  and keep the states apart from each other. `--accent-ink` mixes in the accent, which is white here:
  wherever it is text in light it also needs 4.5:1.
- Put the calculation in a test (composite the layers, then the ratio) that reads the values from
  `styles.css`, so a later colour cannot break it. Cover white and black desktops.

## 4. Terminal text in light

Claude Code uses its own dark theme and sends near-white 24-bit colours. `LIGHT_ANSI` only covers the 16
basic ones, so "(shift+tab to cycle)" is white on light grey.

- In light set xterm's `minimumContrastRatio` to 4.5; in dark leave it at 1.
- xterm measures against `theme.background` and ignores its alpha. With `#00000000` it would measure against
  black and make the text lighter. In light use a light grey with alpha 00 that matches the worst case of
  point 3. `clearDefaultBackground` must keep working, and it must stay fully transparent.
- `hive-light` chosen as terminal theme inside the dark app paints `#f5f5f5`: it takes the light path too.
- Adjust `LIGHT_ANSI` to 4.5:1 on the same grey. Switching the theme has to update terminals already open.
- Put the theme and ratio choice in a small pure function and test it.

## Done when

`npx tsc --noEmit` (the project's typecheck) and the renderer tests pass. Report the contrast of each colour,
what you decided differently, and what you could not verify. Do not run `npm run build`, `check` or `e2e`.
