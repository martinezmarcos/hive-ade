import { expect, it } from 'vitest'
import { contrastRatio, mixRgb, rgbHue, type RGB } from '../state/color'
import { messageColor } from './messageColor'

const dark: RGB = [50, 50, 50], light: RGB = [230, 230, 230]
const blue: RGB = [76, 157, 248]
const darkText: RGB[] = [[168, 168, 168], [255, 255, 255]]
const lightText: RGB[] = [[32, 32, 32], [65, 65, 65]]

function saturation(rgb: RGB) {
  const max = Math.max(...rgb) / 255, min = Math.min(...rgb) / 255
  return (max - min) / (1 - Math.abs(max + min - 1))
}

it('draws either Claude polarity over either Hive theme and checks each actual foreground', () => {
  for (const original of [dark, light]) for (const base of [[20, 20, 20], [230, 230, 230]] as RGB[]) {
    const text = original === dark ? darkText : lightText
    const paint = messageColor(original, base, blue, { darkest: base, brightest: base }, text)!
    expect(paint).toBeDefined()
    const actual = mixRgb(paint.color, base, paint.opacity)
    for (const foreground of text) expect(contrastRatio(foreground, actual)).toBeGreaterThanOrEqual(4.5)
    expect(saturation(paint.color)).toBeLessThanOrEqual(.17)
    const lightness = (Math.max(...paint.color) + Math.min(...paint.color)) / 510
    expect(lightness).toBeCloseTo(original === dark ? .10 : .94, 2)
    if ((original === dark) === (base[0] < 100)) expect(paint.opacity).toBeLessThanOrEqual(.6)
    else expect(paint.opacity).toBeGreaterThan(.6)
  }
})

it('uses the minimum glass opacity that keeps all text readable, rather than matching the original background', () => {
  const base: RGB = [100, 100, 100]
  const backdrop = { darkest: base, brightest: base }
  const paint = messageColor(dark, [12, 12, 20], blue, backdrop, darkText)!
  expect(paint.opacity).toBeGreaterThanOrEqual(.45)
  expect(paint.opacity).toBeLessThanOrEqual(.6)
  const actual = mixRgb(paint.color, base, paint.opacity)
  expect(contrastRatio(darkText[0]!, actual)).toBeGreaterThanOrEqual(4.5)
  expect(actual[0]).toBeGreaterThan(dark[0])
  const brightOnly = messageColor(dark, [12, 12, 20], blue, backdrop, [[255, 255, 255]])!
  expect(brightOnly.opacity).toBeLessThan(paint.opacity)
})

it('keeps a subtle wallpaper hue for white and grey accents over green glass', () => {
  const base: RGB = [65, 94, 70]
  for (const accent of [[255, 255, 255], [128, 128, 128]] as RGB[]) {
    const paint = messageColor(dark, [12, 12, 12], accent, { darkest: base, brightest: base }, darkText, 120)!
    expect(paint.color[1]).toBeGreaterThan(paint.color[0])
    expect(paint.color[0]).toBe(paint.color[2])
    expect(saturation(paint.color)).toBeLessThanOrEqual(.17)
    expect(paint.opacity).toBeLessThanOrEqual(.6)
    const actual = mixRgb(paint.color, base, paint.opacity)
    expect(rgbHue(actual)).toBeGreaterThan(90)
    expect(actual[1]).toBeLessThan(base[1])
    expect(contrastRatio(darkText[0]!, actual)).toBeGreaterThanOrEqual(4.5)
  }
})

it('retains contrast across the full possible backdrop range', () => {
  const backdrop = { darkest: [0, 0, 0] as RGB, brightest: [255, 255, 255] as RGB }
  for (const original of [dark, light]) {
    const text = original === dark ? darkText : lightText
    const paint = messageColor(original, [13, 13, 18], blue, backdrop, text)!
    expect(paint).toBeDefined()
    const base = original === dark ? backdrop.brightest : backdrop.darkest
    const actual = mixRgb(paint.color, base, paint.opacity)
    for (const foreground of text) expect(contrastRatio(foreground, actual)).toBeGreaterThanOrEqual(4.5)
  }
})

it('adjusts the preferred lightness only if even an opaque tint would fail contrast', () => {
  const base: RGB = [15, 15, 15]
  const text: RGB = [118, 118, 118]
  const paint = messageColor([255, 255, 255], base, blue, { darkest: base, brightest: base }, [text])!
  expect(paint).toBeDefined()
  expect((Math.max(...paint.color) + Math.min(...paint.color)) / 510).toBeGreaterThan(.94)
  expect(contrastRatio(text, mixRgb(paint.color, base, paint.opacity))).toBeGreaterThanOrEqual(4.5)
})
