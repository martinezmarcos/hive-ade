import { expect, it } from 'vitest'
import { contrastRatio, rgbFromHex } from '../state/color'
import { dimForegroundColor, LIGHT_CONTRAST_BACKGROUND } from './theme'

const background = 0xb0b0b000

it.each([0xffffffff, 0x000000ff, 0x24b5d4ff, 0x9d6326ff, 0x24282dff])('adjusts a dim glyph %i to opaque readable color', foreground => {
  const color = dimForegroundColor(foreground, background)
  expect(color.rgba & 255).toBe(255)
  expect(color.rgba >>> 8).toBe(parseInt(color.css.slice(1), 16))
  expect(contrastRatio(rgbFromHex(color.css), rgbFromHex(LIGHT_CONTRAST_BACKGROUND))).toBeGreaterThanOrEqual(4.5)
  expect(dimForegroundColor(foreground, background | 255)).toEqual(color)
})

it('keeps the mixed hue while darkening only to the contrast threshold', () => {
  const color = dimForegroundColor(0x24b5d4ff, background)
  const [r, g, b] = rgbFromHex(color.css)
  expect(r).toBeLessThan(g)
  expect(g).toBeLessThan(b)
  expect(contrastRatio([r + 1, g + 1, b + 1], rgbFromHex(LIGHT_CONTRAST_BACKGROUND))).toBeLessThan(4.5)
})
