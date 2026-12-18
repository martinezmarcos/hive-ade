# Front: second round of glass-and-light

Checked in the real app: Flow is glass now, light reads well at 72% and 15%, 24-bit white text is fixed in
terminals that were already open. Three things are left. Same limits as the first brief.

## 1. Half-transparent terminal pixels come out too light

addon-webgl 0.19 calls `gl.blendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA)` (GlyphRenderer.ts:206) on a canvas that
is premultiplied and starts clear. Alpha is written as a*a, so a pixel at 50% covers only 25% of what is
behind and adds its colour on top: dim text, and the soft edges of every letter, are lighter than the glass.
Color has to keep those factors and alpha needs `ONE, ONE_MINUS_SRC_ALPHA` (`blendFuncSeparate`).

- Fix it next to `clearDefaultBackground`, on the context of that addon (`_renderer._gl`), so it also holds
  when the renderer is built again after a restored context. Both themes. If the private field is missing, do
  nothing, as the existing patch does. `clearDefaultBackground` must still work.

## 2. Dim text in light

xterm asks half the ratio of dim cells, or halves the opacity of those that pass: 2.25:1 to 3:1. Claude Code
writes its hints dim, which is exactly what the user could not read.

- In light, a dim cell on the default background (not inverse) gets an opaque colour: its own colour mixed
  half with the reference background, then darkened until it has 4.5:1. Cells with their own background, and
  dark, stay as xterm does them.
- The place is `TextureAtlas._getForegroundColor(bg, bgColorMode, bgColor, fg, fgColorMode, fgColor, inverse,
  dim, bold, exclude)`, which returns `{ css, rgba }`. The atlas is shared between terminals and replaced when
  options change, so patch the prototype once and decide by the atlas's own `_config` (its
  `minimumContrastRatio` and `colors.background`), never by a variable of one terminal.
- The colour maths is a pure function in `terminal/theme.ts`, with tests.

## 3. A coloured accent in light

10% for every accent leaves a blue or green accent looking like plain ink. Take the largest strength, up to
68%, with which `--accent-ink` still has 4.5:1 on the worst case, computed from the accent. White stays as it
is now. Test white, black, a blue, a yellow and a green.

Done when the typecheck and the renderer tests pass.
