# Front: glass that adapts to the wallpaper, no grey text, and a message box of our own

The user loves the clear glass and runs the dark theme at 15 to 50% surface opacity. Over a bright
wallpaper grey text cannot be read at all. The floor of 70% in `surfaceAlpha` makes it readable but
kills the glass, so it goes. Two goals with the same weight: **every letter reads well, whatever is
behind**, and **the glass stays as clear as that allows**.

Only `src/renderer/**` and `docs/front-notes.md`. No commit.

## 1. Measure the wallpaper

New in the contract: `hive.system.wallpaper()` gives the bytes of the picture behind the window, or null
when it cannot be known, and the event `wallpaper.changed` says to read it again. Subscribe before reading,
and drop the answer of an older read.

- Decode with `createImageBitmap(new Blob([bytes]))`, draw it small (about 64 cells on the long side, smoothed,
  in steps so that it averages), and take the relative luminance of the brightest and of the darkest cells
  (percentiles 99 and 1). The compositor blurs, so small details do not count. Keep only those two numbers.
- Null, or anything that fails to decode: brightest 1 and darkest 0, the worst case. It must never throw.
- Start from the worst case until it is measured, and remember the last measure in memory only.
- The maths goes in a pure, tested module.

## 2. Clear window, smoked text areas

- `--surface-alpha` is the user's number again in both themes: no floor. `solid` is still 1.
- New `--smoke`: the alpha of a veil in the shell colour that goes behind text. It is the smallest that gives
  every text colour **at least 4.5:1** on the worst wallpaper cell (brightest for dark, darkest for light),
  counting the surface below it and the hover and selected veils above it. Aim for 5:1 where it costs little.
  With a dark wallpaper and the dark theme it comes out as 0, and the glass is as clear as the user asked.
- Every area with text sits on the smoke: title bar, sidebar, status bar, view headers, Flow tiles, Stats and
  Automations cards, inbox, settings, files, diffs, and the terminal panes. Gaps between tiles stay clear.
  No text may sit straight on the bare surface. Never stack two smokes: a tile inside a smoked view would
  count twice, so choose one level for each place.
- Popovers, menus and dialogs: `--modal-alpha` needs enough for text as well, with whatever is behind them.
- Give the smoked areas the glass look: the hairline and a faint top highlight, as the update button has.
  Keep it quiet. No glow, no gradients that show.
- `updateBaseAlpha`, `accentStrength` and the filled buttons keep working with the new numbers.

## 3. No grey text

- In the dark theme `--muted`, `--faint` and `--flow-secondary` become near white (about `#eceef0`), and in the
  light theme near black. Secondary text differs by size and weight, not by being dimmer.
- Remove `opacity` from anything that holds text, placeholders and disabled controls included. Show disabled
  with another cue, such as no fill and no hover. Inactive panes: keep the setting, but do not dim the text
  under 4.5:1.
- State colours stay recognisable (working teal, needs you pink, failed red, pull purple) and reach 4.5:1 in
  the same worst case. The smoke may be what makes them reach it.

## 4. Terminal text

- `minimumContrastRatio` is 1 in the dark theme, so the greys of Claude Code (`#888888`, `#999999`, dim text) are
  painted as they come. Use 4.5 or more in both themes. xterm measures against the RGB of `theme.background` even
  with alpha 0, so give it the colour that the worst wallpaper cell has under surface and smoke. It depends on
  the settings and the wallpaper: compute it and pass it, and update open terminals when it changes.
- `fixDim` only handles the light theme with one fixed background. Generalise it to any background, lightening
  in the dark theme. Keep the hue of colours.

## 5. The box of the user's message

Claude Code paints the user's message as whole rows with an explicit background. Captured from 2.1.351:

```
row 6  "❯ Hello there, please review…"   bg #323232 from column 0 to the last one
row 7  "  Hello there, please review…"   same bg
row 8  "  Hello there, please review…"   same bg
row 12 "❯ Short one"                     bg #323232 from column 0 to the last one
```

On glass that is a flat grey slab. Replace it with one of ours:

- A group is consecutive rows with the same explicit background from column 0 to the last column, whose first
  row starts with `❯`, `›` or `>`. Look above the viewport for that first row, with a limit (about 200 rows).
  Nothing else may match: diffs, selections, inverse text, status lines and full-screen apps keep their colours.
- Draw each group as one rounded rectangle (radius about 8 px) in a layer behind the canvas, translucent, in the
  tint of the window and with a hint of the accent, plus the hairline and top highlight. It must look like the
  Flow tiles. In the default dark theme it must not look grey. Text on it reaches 4.5:1.
- Make the original background of those cells clear in `_updateRectangle` (see `clearDefaultBackground`), and only
  for those groups. Without WebGL, or if a private hook is missing, leave the box of Claude as it is.
- The text inside is measured by xterm against the cell's own background, so check the real one too.
- Layout: inset by a pixel or two so that neighbours do not touch, clipped at the top and bottom of the viewport
  with square corners there.
- It must follow scrolling, resizing, streaming, font size and splits in the same frame, with no lag and no flicker.
  Do it on xterm's render event, only for the rows on screen, reusing the elements. No timers and no React.
- The finding of groups is a pure function over rows, with tests: wrapped messages, a group cut by the top of
  the viewport, two messages in a row, a diff block, and a row that only starts with `>` without background.

## Tests

Replace the tests that assert the old floor. Contrast tests run over wallpapers black, white, mid green
`rgb(204, 219, 197)` and a saturated one, with opacities 15, 49, 72 and 100%, accents white, black and blue,
both themes, for every text colour on every kind of area, hover and selected included. Also assert that the
glass is clear: dark theme, black wallpaper, 15%: the smoke is 0. With the mid green at 15%, text areas end at
60% total or less.

Run `npm run check` at the end. Write what you decided in `docs/front-notes.md`.
