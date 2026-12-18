# Front: the faces of OpenBot agents

Each agent of OpenBot has a face of its own there. Show it in Hive wherever one appears, next to the name the
user gave it. Only `src/renderer/**` and `docs/front-notes.md`. No dependencies. Do not commit.

`OpenBotAgent.avatar` has `shape`, `expression` and `color`. Two pictures are in `src/renderer/src/assets/`:

- `openbot-bodies.webp`: 13 grey bodies in one row of 80x80 cells, in the order of `OPENBOT_SHAPES`.
- `openbot-eyes.webp`: the eyes. A column for each of `OPENBOT_EXPRESSIONS`, a row for each shape. Same cells.

Write a component `OpenBotFace` that paints the body in `color` and the eyes over it on a canvas, once for each
different face (cache it). Sharp at 1x and 2x, sizes 16 to 40 px. For each pixel of the body cell, the grey picks a
colour in this ramp (ported from bloub, MIT, already in NOTICE), and an alpha under 22 becomes
`max(0, 2 * alpha - 22)`. This is checked against the original; keep the numbers:

```js
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
const FELT = 0.55
/** What each grey of the felt becomes in a colour, as bloub does it. */
function tintRamp(hex) {
  const n = Number.parseInt(hex.slice(1), 16)
  const colour = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255))
  const ramp = new Uint8ClampedArray(768)
  for (let grey = 0; grey < 256; grey++) {
    const light = (toLinear(grey / 255) / toLinear(FELT)) ** 0.6
    const sheen = 0.08 * Math.max(0, (grey / 255 - FELT) / (1 - FELT)) ** 2
    for (let c = 0; c < 3; c++) {
      const v = Math.min(1, colour[c] * light)
      const out = Math.round(toSrgb(v + (1 - v) * sheen) * 255)
      ramp[grey * 3 + c] = Math.round(255 * (out / 255) ** 1.18)
    }
  }
  return ramp
}
```

Where:

- Flow: the rows of the OpenBot group (the face at the right, where the provider logo is now, at 24 px), the main
  tile (32 px before the name) and "Needs you".
- Automations: each OpenBot routine, before its name.
- The "Send to OpenBot" dialog: each agent. If a native select cannot show it, use the picker the app has.
- The provider (Claude, Codex…) stays, small and quiet, in the main tile only, in place of its plain name there:
  logo and name.
- Nothing changes for Hive's own agents.

The face is decoration: `aria-hidden`, since the name is always beside it. Until the pictures load, keep the space
empty so nothing moves. State marks stay as they are: the colour of a face says nothing about its state. If the
name of the agent changes in OpenBot or its face does, it updates with the state.

Put the choice of the cell and the ramp in pure functions with tests. Done when `npm run typecheck` and the renderer
tests pass. Also there: the light and dark themes and 390 px.
