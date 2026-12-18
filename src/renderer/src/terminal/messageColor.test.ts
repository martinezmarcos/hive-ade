import { expect, it } from 'vitest'
import { contrastRatio, luminance, mixRgb, rgbHue, type RGB } from '../state/color'
import { messageColor } from './messageColor'

const dark: RGB = [50, 50, 50], light: RGB = [230, 230, 230]
const blue: RGB = [76, 157, 248]

it('draws dark Claude messages on light Hive and light messages on dark Hive with their original contrast polarity', () => {
  for (const original of [dark, light]) for (const base of [[20, 20, 20], [230, 230, 230]] as RGB[]) {
    const paint = messageColor(original, base, blue, { darkest: base, brightest: base })!
    expect(paint).toBeDefined()
    const actual = mixRgb(paint.color, base, paint.opacity)
    const foreground: RGB = original === dark ? [168, 168, 168] : [32, 32, 32]
    expect(contrastRatio(foreground, actual)).toBeGreaterThanOrEqual(4.5)
    if (original === dark) expect(luminance(actual)).toBeLessThanOrEqual(luminance(original))
    else expect(luminance(actual)).toBeGreaterThanOrEqual(luminance(original))
  }
})

it('keeps a visible blue tint and separates the default dark box from the pane', () => {
  const base: RGB = [20, 20, 20]
  const paint = messageColor(dark, [12, 12, 20], blue, { darkest: base, brightest: base })!
  const actual = mixRgb(paint.color, base, paint.opacity)
  expect(paint.opacity).toBeLessThan(1)
  expect(Math.max(...actual) - Math.min(...actual)).toBeGreaterThan(20)
  expect(luminance(actual) - luminance(base)).toBeGreaterThan(.008)
  expect(actual[2]).toBeGreaterThan(actual[0])
})

it('uses the wallpaper hue for white and grey accents', () => {
  const base: RGB = [20, 20, 20]
  for (const accent of [[255, 255, 255], [128, 128, 128]] as RGB[]) {
    const paint = messageColor(dark, [12, 12, 12], accent, { darkest: base, brightest: base }, 120)!
    const actual = mixRgb(paint.color, base, paint.opacity)
    expect(rgbHue(actual)).toBeCloseTo(120, 0)
    expect(Math.max(...actual) - Math.min(...actual)).toBeGreaterThan(20)
  }
})

it('retains contrast across the full possible backdrop range', () => {
  const backdrop = { darkest: [0, 0, 0] as RGB, brightest: [255, 255, 255] as RGB }
  for (const original of [dark, light]) {
    const paint = messageColor(original, [13, 13, 18], blue, backdrop)!
    expect(paint).toBeDefined()
    const base = original === dark ? backdrop.brightest : backdrop.darkest
    const actual = mixRgb(paint.color, base, paint.opacity)
    expect(contrastRatio(original === dark ? [255, 255, 255] : [0, 0, 0], actual)).toBeGreaterThanOrEqual(4.5)
  }
})
