import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { accentStrength, surfaceAlpha, textOnAccent, updateBaseAlpha } from './appearance'
import { LIGHT_CONTRAST_BACKGROUND, terminalTheme } from '../terminal/theme'

it('chooses the higher contrast text from accent luminance', () => {
  expect(textOnAccent('#ffffff')).toBe('#000000')
  expect(textOnAccent('#000000')).toBe('#ffffff')
  expect(textOnAccent('#ffff00')).toBe('#000000')
  expect(textOnAccent('#14265a')).toBe('#ffffff')
  expect(textOnAccent('#757575')).toBe('#ffffff')
  expect(textOnAccent('#767676')).toBe('#000000')
})


const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')

function block(selector: string) {
  const start = css.indexOf(selector + ' {')
  expect(start, selector).toBeGreaterThanOrEqual(0)
  return css.slice(start, css.indexOf('}', start))
}

function token(selector: string, name: string) {
  const value = block(selector).match(new RegExp(name + ':\\s*([^;]+);'))?.[1]
  expect(value, selector + ' ' + name).toBeDefined()
  return value!
}

type RGB = number[]
const rgb = (hex: string): RGB => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const percent = (value: string) => Number(value.match(/([\d.]+)%/)?.[1]) / 100

function composite(top: RGB, bottom: RGB, alpha: number): RGB {
  return top.map((channel, i) => channel * alpha + bottom[i]! * (1 - alpha))
}

function luminance(color: RGB) {
  const [r, g, b] = color.map(c => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return .2126 * r! + .7152 * g! + .0722 * b!
}

function contrast(a: RGB, b: RGB) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high! + .05) / (low! + .05)
}

// The user's achromatic tint and white accent. Include the card's zero panel
// alpha, then the same wash used in both Flow and Stats, and a nested hover.
function lightSurfaces(desktop: string, accent = '#ffffff') {
  const light = '.app.light'
  const ink = rgb(token(light, '--ink'))
  const shellLevel = percent(token(light, '--shell-l')) * 255
  const cardLevel = percent(token(light, '--card-l')) * 255
  const shell = composite(rgb(accent), Array(3).fill(shellLevel), percent(token('.app', '--shell')))
  const surface = composite(shell, rgb(desktop), surfaceAlpha(.15, true, false))
  const panel = composite(Array(3).fill(cardLevel), surface, 0)
  const tile = composite(ink, panel, percent(token(light, '--wash')))
  const hover = composite(ink, tile, percent(token('.app', '--hover')))
  return { ink, tile, hover }
}

it('keeps enough surface behind the text across the slider range, and solid stays solid', () => {
  expect(surfaceAlpha(.15, true, false)).toBeCloseTo(.7875)
  expect(surfaceAlpha(.72, true, false)).toBeCloseTo(.93)
  expect(surfaceAlpha(1, true, false)).toBe(1)
  expect(surfaceAlpha(.15, false, false)).toBeCloseTo(.745)
  expect(surfaceAlpha(1, false, false)).toBe(1)
  expect(surfaceAlpha(.15, true, true)).toBe(1)
  expect(surfaceAlpha(.15, false, true)).toBe(1)
  expect(accentStrength('#ffffff', false)).toBe(68)
})

it.each(['#000000', '#ffffff'])('keeps light palette text readable over %s desktop, including a hovered tile', desktop => {
  const { ink, tile, hover } = lightSurfaces(desktop)
  const colors = ['--muted', '--faint', '--green', '--red', '--amber', '--syn-keyword', '--syn-string',
    '--syn-number', '--syn-function', '--syn-type', '--syn-property']
  const flowColors = ['--flow-secondary', '--flow-working', '--flow-needs', '--flow-pull', '--flow-added', '--flow-removed']
  for (const background of [tile, hover]) {
    expect(contrast(ink, background), '--ink').toBeGreaterThanOrEqual(7)
    for (const name of colors) expect(contrast(rgb(token('.app.light', name)), background), name).toBeGreaterThanOrEqual(4.5)
    expect(contrast(rgb(token('.app.light .flow', '--flow-text')), background), '--flow-text').toBeGreaterThanOrEqual(7)
    for (const name of flowColors) expect(contrast(rgb(token('.app.light .flow', name)), background), name).toBeGreaterThanOrEqual(4.5)
    expect(token('.app', '--accent-ink')).toBe('color-mix(in srgb, var(--accent) var(--accent-strength, 35%), var(--ink))')
    const accent = composite(rgb('#ffffff'), ink, accentStrength('#ffffff', true) / 100)
    expect(contrast(accent, background), '--accent-ink').toBeGreaterThanOrEqual(4.5)
  }
  expect(contrast(rgb(token('.app.light .flow', '--flow-on-primary')), rgb(token('.app.light .flow', '--flow-text')))).toBeGreaterThanOrEqual(4.5)
})

function darkSurfaces(desktop: string, accent = '#ffffff') {
  const app = '.app'
  const ink = rgb(token(app, '--ink'))
  const shell = composite(rgb(accent), Array(3).fill(percent(token(app, '--shell-l')) * 255), percent(token(app, '--shell')))
  const surface = composite(shell, rgb(desktop), surfaceAlpha(.15, false, false))
  const tile = composite([0, 0, 0], surface, percent(token(app, '--wash')))
  const hover = (under: RGB) => composite(ink, under, percent(token(app, '--hover')))
  return { ink, surface, tile, hoveredSurface: hover(surface), hoveredTile: hover(tile) }
}

it.each(['#000000', '#ffffff'])('keeps dark palette text readable over %s desktop, including a hovered tile', desktop => {
  const { ink, surface, tile, hoveredSurface, hoveredTile } = darkSurfaces(desktop)
  const colors = ['--muted', '--faint', '--green', '--red', '--amber', '--syn-keyword', '--syn-string',
    '--syn-number', '--syn-function', '--syn-type', '--syn-property']
  const flowColors = ['--flow-text', '--flow-secondary', '--flow-working', '--flow-needs', '--flow-pull', '--flow-added', '--flow-removed']
  expect(contrast(ink, hoveredSurface), '--ink').toBeGreaterThanOrEqual(4.5)
  for (const background of [surface, tile, hoveredTile]) {
    for (const name of colors) expect(contrast(rgb(token('.app', name)), background), name).toBeGreaterThanOrEqual(4.5)
  }
  for (const background of [tile, hoveredTile]) {
    for (const name of flowColors) expect(contrast(rgb(token('.flow', name)), background), name).toBeGreaterThanOrEqual(4.5)
  }
})

it.each(['#ffffff', '#000000', '#2563eb', '#ffff00', '#16a34a'])('uses a legible dark accent strength for %s', accent => {
  const { ink, surface } = darkSurfaces('#ffffff', accent)
  expect(contrast(composite(rgb(accent), ink, accentStrength(accent, false) / 100), surface)).toBeGreaterThanOrEqual(4.5)
})

it('uses the same translucent wash for Flow tiles and Stats cards', () => {
  expect(token('.flow', '--flow-card')).toBe('var(--wash)')
  expect(block('.stats-card, .stats-agent')).toContain('background: var(--wash)')
  expect(block('.flow')).not.toMatch(/\n\s*background:/)
})

it('uses transparent, contrast-aware terminal colors in both light paths', () => {
  const light = terminalTheme(true, 'hive-dark')
  const forced = terminalTheme(false, 'hive-light')
  const dark = terminalTheme(false, 'hive-dark')
  expect(light.minimumContrastRatio).toBe(4.5)
  expect(forced.minimumContrastRatio).toBe(4.5)
  expect(dark.minimumContrastRatio).toBe(1)
  expect(light.hostBackground).toBe('transparent')
  expect(forced.hostBackground).toBe('#f5f5f5')
  expect(dark.hostBackground).toBe('transparent')
  expect(light.theme).toEqual(forced.theme)
  expect(light.theme.background).toBe(LIGHT_CONTRAST_BACKGROUND + '00')
  expect(dark.theme.background).toBe('#00000000')
  const { tile } = lightSurfaces('#000000')
  expect(rgb(LIGHT_CONTRAST_BACKGROUND)).toEqual(tile.map(Math.round))
  for (const name of ['foreground', 'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const) {
    expect(contrast(rgb(light.theme[name]!), rgb(LIGHT_CONTRAST_BACKGROUND)), name).toBeGreaterThanOrEqual(4.5)
  }
})

it.each(['#ffffff', '#000000', '#2563eb', '#ffff00', '#16a34a'])('uses a legible light accent strength for %s', accent => {
  const strength = accentStrength(accent, true)
  expect(strength).toBeLessThanOrEqual(68)
  const { ink, hover } = lightSurfaces('#000000', accent)
  expect(contrast(composite(rgb(accent), ink, strength / 100), hover)).toBeGreaterThanOrEqual(4.5)
  if (accent === '#ffffff') expect(strength).toBe(10)
  else {
    expect(strength).toBeGreaterThan(10)
    if (strength < 68) expect(contrast(composite(rgb(accent), ink, (strength + 1) / 100), hover)).toBeLessThan(4.5)
  }
})

it.each(['#000000', '#ffffff'])('keeps the update button legible at all tested opacities over %s', desktop => {
  const darkButton = '.app:not(.light):not([data-reduced=true]) .update'
  const darkVeils = [percent(token(darkButton, '--update-veil')), percent(token(darkButton + ':enabled:hover', '--update-veil'))]
  expect(darkVeils).toEqual([.12, .14])
  expect(token('.update', '--update-base')).toContain('var(--update-base-alpha, 0)')
  expect(token(darkButton + ':enabled:hover', '--update-base')).toContain('var(--update-hover-base-alpha, 0)')
  expect(token('.update', '--update-veil')).toBe('var(--wash)')
  expect(block('.update:enabled:hover')).toContain('--update-veil: var(--hover)')
  expect(block('.app[data-reduced=true] .update')).toContain('--update-base: var(--shell)')
  for (const light of [false, true]) {
    const selector = light ? '.app.light' : '.app'
    const ink = rgb(token(selector, '--ink'))
    const shellLevel = percent(token(selector, '--shell-l')) * 255
    for (const accent of ['#000000', '#ffffff']) {
      const shell = composite(rgb(accent), Array(3).fill(shellLevel), percent(token('.app', '--shell')))
      for (const veil of light ? ['--wash', '--hover'].map(name => percent(token('.app', name))) : darkVeils) {
        let lastBacking = 1
        for (const opacity of [.15, .4, .72, 1]) {
          const alpha = surfaceAlpha(opacity, light, false)
          const backing = light ? 0 : updateBaseAlpha(alpha, accent, 240, 0, veil)
          expect(backing).toBeLessThanOrEqual(lastBacking)
          lastBacking = backing
          const surface = composite(shell, rgb(desktop), alpha)
          const base = composite(shell, surface, backing)
          expect(contrast(ink, composite(ink, base, veil))).toBeGreaterThanOrEqual(4.5)
          if (!light && backing > 0) {
            const whiteSurface = composite(shell, rgb('#ffffff'), alpha)
            const weaker = composite(ink, composite(shell, whiteSurface, backing - .01), veil)
            expect(contrast(ink, weaker.map(Math.ceil))).toBeLessThan(4.5)
          }
          if (opacity === 1) expect(backing).toBe(0)
        }
      }
      for (const veil of ['--wash', '--hover']) {
        expect(contrast(ink, composite(ink, shell, percent(token('.app', veil))))).toBeGreaterThanOrEqual(4.5)
      }
    }
  }
})

it('removes the dark backing when the ink veil alone has enough contrast', () => {
  expect(updateBaseAlpha(.72, '#000000', 240, 0)).toBe(0)
  expect(updateBaseAlpha(.8, '#4c9df8', 240, 0)).toBe(0)
  expect(updateBaseAlpha(.8, '#4c9df8', 240, 0, .14)).toBe(0)
  expect(updateBaseAlpha(.72, '#ffffff', 240, 0)).toBeGreaterThan(0)
  expect(updateBaseAlpha(.85, '#ffffff', 240, 0, .14)).toBe(0)
})
