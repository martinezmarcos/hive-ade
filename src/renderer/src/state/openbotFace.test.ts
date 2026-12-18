import { expect, it } from 'vitest'
import { OPENBOT_EXPRESSIONS, OPENBOT_SHAPES } from '@shared/contract'
import { faceCells, tintBody, tintRamp } from './openbotFace'

it('selects every body and eye cell in the sheet order', () => {
  for (const [row, shape] of OPENBOT_SHAPES.entries()) {
    for (const [column, expression] of OPENBOT_EXPRESSIONS.entries()) {
      expect(faceCells({ shape, expression })).toEqual({
        body: { x: row * 80, y: 0 },
        eyes: { x: column * 80, y: row * 80 }
      })
    }
  }
})

it('preserves the bloub felt ramp and sheen for colored, black and white bodies', () => {
  const samples = (color: string) => {
    const ramp = tintRamp(color)
    expect(ramp.length).toBe(768)
    return [0, 64, 140, 200, 255].map(grey => Array.from(ramp.slice(grey * 3, grey * 3 + 3)))
  }
  expect(samples('#804020')).toEqual([[0, 0, 0], [65, 27, 10], [113, 50, 22], [149, 75, 45], [181, 104, 78]])
  expect(samples('#000000')).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0], [29, 29, 29], [65, 65, 65]])
  expect(samples('#ffffff')).toEqual([[0, 0, 0], [153, 153, 153], [255, 255, 255], [255, 255, 255], [255, 255, 255]])
})

it('tints the body pixels and softens only alpha below 22', () => {
  const pixels = new Uint8ClampedArray([0, 5, 9, 0, 64, 64, 64, 11, 140, 140, 140, 21, 200, 200, 200, 22, 255, 255, 255, 255])
  tintBody(pixels, tintRamp('#804020'))
  expect(Array.from(pixels)).toEqual([0, 0, 0, 0, 65, 27, 10, 0, 113, 50, 22, 20, 149, 75, 45, 22, 181, 104, 78, 255])
})
