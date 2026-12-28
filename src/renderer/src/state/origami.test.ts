import { expect, it } from 'vitest'
import { BOT_COLORS, BOT_PAPERS, BOT_SHAPES } from '@shared/contract'
import { foldFace, MODELS, secondColor } from './origami'

it('folds every shape in every paper, inside its square and with real colors', () => {
  for (const shape of BOT_SHAPES) for (const paper of BOT_PAPERS) for (const color of [...BOT_COLORS, '#000000', '#ffffff', '#808080']) {
    const sides = foldFace({ shape, paper, color })
    expect(sides).toHaveLength(MODELS[shape].folds.length * (MODELS[shape].whole ? 1 : 2))
    for (const { points, fill } of sides) {
      expect(fill).toMatch(/^#[\da-f]{6}$/)
      for (const n of points.split(/[ ,]/).map(Number)) expect(n >= 0 && n <= 64, `${shape} ${points}`).toBe(true)
    }
  }
})
it('blends into another color, and shows white only on two-sided paper', () => {
  for (const color of BOT_COLORS) expect(secondColor(color)).not.toBe(color)
  const fills = (paper: (typeof BOT_PAPERS)[number]) => foldFace({ shape: 'fox', paper, color: '#ee6a3a' }).map(s => s.fill)
  expect(fills('blend')).not.toEqual(fills('tones'))
  expect(fills('two-sided').filter((fill, i) => fill !== fills('tones')[i])).toHaveLength(4)
})
