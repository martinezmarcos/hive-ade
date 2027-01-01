import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { accentStrength, surfaceAlpha, textOnAccent, updateBaseAlpha } from './appearance'
import { contrastRatio, luminance, mixRgb, rgbFromHex, type RGB } from './color'
import { glassPalette, shellRgb, rgbHex } from './glass'
import { connectWallpaper, behind, getWallpaper, measureCells, seesThrough, UNKNOWN_WALLPAPER } from './wallpaper'
import { terminalTheme } from '../terminal/theme'
import { DEFAULT_SETTINGS, type HiveApi } from '@shared/contract'

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
function token(selector: string, name: string) {
  const start = css.indexOf(selector + ' {')
  const value = css.slice(start, css.indexOf('}', start)).match(new RegExp(name + ':\\s*([^;]+);'))?.[1]
  expect(value, selector + ' ' + name).toBeDefined()
  return value!
}

it('chooses the higher contrast text from accent luminance', () => {
  for (const accent of ['#ffffff', '#000000', '#ffff00', '#14265a', '#2563eb', '#757575', '#767676'])
    expect(contrastRatio(rgbFromHex(textOnAccent(accent)), rgbFromHex(accent))).toBeGreaterThanOrEqual(4.5)
})

it('uses the requested glass opacity in both themes and keeps solid surfaces solid', () => {
  for (const light of [false, true]) for (const opacity of [.15, .49, .72, 1]) {
    expect(surfaceAlpha(opacity, light, false)).toBe(opacity)
    expect(surfaceAlpha(opacity, light, true)).toBe(1)
  }
})

it('measures the percentile luminance without retaining image data', () => {
  const pixels = new Uint8ClampedArray(400 * 4)
  for (let i = 0; i < 400; i++) {
    const channel = i === 0 ? 0 : i === 399 ? 255 : i < 200 ? 64 : 192
    pixels.set([channel, channel, channel, 255], i * 4)
  }
  expect(measureCells(pixels)).toEqual({ darkest: luminance([64,64,64]), brightest: luminance([192,192,192]) })
  expect(measureCells(new Uint8ClampedArray([30,160,30,255,90,220,90,255])).hue).toBe(120)
  expect(measureCells(new Uint8ClampedArray())).toEqual(UNKNOWN_WALLPAPER)
  expect(measureCells(new Uint8ClampedArray([255,255,255,0]))).toEqual(UNKNOWN_WALLPAPER)
})

const names = ['--ink', '--muted', '--faint', '--green', '--red', '--amber', '--syn-keyword', '--syn-string',
  '--syn-number', '--syn-function', '--syn-type', '--syn-property']
const flowNames = ['--flow-text', '--flow-secondary', '--flow-working', '--flow-needs', '--flow-pull', '--flow-added', '--flow-removed']
const wallpapers: RGB[] = [[0,0,0], [255,255,255], [204,219,197], [20,220,90], [0,0,255]]

it.each(wallpapers)('maintains text contrast across wallpaper colors %j', (...channels) => {
  const wallpaper = channels as RGB
  const measure = { darkest: luminance(wallpaper), brightest: luminance(wallpaper) }
  for (const light of [false, true]) for (const alpha of [.15,.49,.72,1]) for (const accent of ['#ffffff','#000000','#2563eb']) {
    const selector = light ? '.app.light' : '.app'
    const shell = shellRgb(light, accent, 240, 0)
    const glass = glassPalette(light, alpha, shell, measure)
    const surface = mixRgb(shell, wallpaper, alpha)
    const smoked = mixRgb(shell, surface, glass.smoke)
    const modal = mixRgb(shell, light ? [0,0,0] : [255,255,255], glass.modal)
    const color = (value: string) => {
      const state = glass.states.find(state => value.startsWith('var(--state-' + state.name + '-text,'))
      return state?.text ?? rgbFromHex(value)
    }
    const colors = [...names.map(name => color(token(selector, name))),
      ...flowNames.map(name => color(token(light ? '.app.light .flow' : '.flow', name)))]
    const ink = colors[0]!
    const accentInk = mixRgb(rgbFromHex(accent), ink, accentStrength(accent, light, glass.contrastBackground) / 100)
    const pole: RGB = light ? [255,255,255] : [0,0,0]
    const veilAlpha = (name: string) => Number(token(selector, name).match(/([\d.]+)%/)?.[1]) / 100
    const hover = veilAlpha('--hover'), selected = veilAlpha('--selected'), wash = veilAlpha('--wash')
    expect([hover, selected]).toEqual(light ? [.05,.3] : [.06,.18])
    const group = veilAlpha('--selected-group'), session = veilAlpha('--selected-session')
    expect(group).toBe(light ? .15 : .08)
    expect(group + (1 - group) * session).toBeCloseTo(selected, 4)
    expect(group + (1 - group) * session).toBeLessThanOrEqual(selected)
    for (const background of [smoked, modal]) {
      const backgrounds = [background, mixRgb(pole, background, wash), mixRgb(ink, background, hover),
        mixRgb(pole, background, selected), mixRgb(ink, mixRgb(pole, background, group), hover),
        mixRgb(pole, mixRgb(pole, background, group), session),
        mixRgb(ink, background, .03)]
      for (const actual of backgrounds) {
        for (const color of [...colors, accentInk]) expect(contrastRatio(color, actual), JSON.stringify({color,actual,alpha,light,accent})).toBeGreaterThanOrEqual(4.5)
        for (const state of glass.states) {
          expect(contrastRatio(state.text, actual), state.name + ' text').toBeGreaterThanOrEqual(4.5)
          expect(contrastRatio(state.mark, actual), state.name + ' mark').toBeGreaterThanOrEqual(3)
        }
      }
    }
    for (const veil of [.12,.14]) {
      const backing = updateBaseAlpha(glass.background, shell, ink, veil)
      expect(contrastRatio(ink, mixRgb(ink, mixRgb(shell, smoked, backing), veil))).toBeGreaterThanOrEqual(4.5)
    }
    const terminal = terminalTheme(light, 'hive-dark', rgbHex(glass.background))
    expect(terminal.minimumContrastRatio).toBe(4.5)
    expect(terminal.theme.background).toBe(rgbHex(glass.background) + '00')
  }
})

it('keeps dark glass clear on black and below 60% total opacity on mid green', () => {
  for (const accent of ['#ffffff','#000000','#2563eb']) {
    const shell = shellRgb(false, accent, 240, 0)
    expect(glassPalette(false, .15, shell, { darkest: 0, brightest: 0 }).smoke).toBe(0)
    const green = luminance([204,219,197])
    const smoke = glassPalette(false, .15, shell, { darkest: green, brightest: green }).smoke
    expect(.15 + .85 * smoke).toBeLessThanOrEqual(.6)
  }
})

it('subscribes before fetching wallpaper and ignores older reads', async () => {
  let changed: (() => void) | undefined
  const reads: ((bytes: Uint8Array) => void)[] = []
  const api = {
    on: (_event: string, listener: () => void) => { changed = listener; return () => { changed = undefined } },
    system: { wallpaper: () => {
      expect(changed).toBeDefined()
      return new Promise<Uint8Array>(resolve => reads.push(resolve))
    } }
  } as unknown as HiveApi
  const disconnect = connectWallpaper(api, async bytes => ({ darkest: bytes![0]! / 10, brightest: bytes![0]! / 10 }))
  changed!()
  reads[1]!(new Uint8Array([8]))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(getWallpaper()).toEqual({ darkest: .8, brightest: .8 })
  reads[0]!(new Uint8Array([1]))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(getWallpaper()).toEqual({ darkest: .8, brightest: .8 })
  changed!()
  disconnect()
  reads[2]!(new Uint8Array([2]))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(getWallpaper()).toEqual({ darkest: .8, brightest: .8 })
})

it('keeps state marks more colorful while adjusting state text for contrast', () => {
  for (const light of [false, true]) {
    const shell = shellRgb(light, '#ffffff', 240, 0)
    const backdrop = light ? 0 : 1
    const palette = glassPalette(light, .15, shell, { darkest: backdrop, brightest: backdrop })
    expect(palette.states.some(state => state.mark.some((channel, i) => channel !== state.text[i]))).toBe(true)
    for (const state of palette.states) {
      const chroma = (rgb: RGB) => Math.max(...rgb) - Math.min(...rgb)
      expect(chroma(state.mark), state.name).toBeGreaterThanOrEqual(chroma(state.text))
      expect(chroma(state.mark), state.name).toBeGreaterThan(30)
    }
  }
})

const onWallpaper = { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_SETTINGS.appearance, glassShows: 'wallpaper' as const } }

it('is glass in an opaque window only with a wallpaper it could measure', async () => {
  const system = { platform: 'win32', appVersion: '', home: '', transparentWindow: false, paintsWallpaper: true, blursWindows: true, keepsBlur: true, embedsPages: true } as const
  const show = async (known: boolean) => {
    const api = { on: () => () => {}, system: { wallpaper: async () => new Uint8Array([1]) } } as unknown as HiveApi
    const disconnect = connectWallpaper(api, async () => (known ? { darkest: 0, brightest: .5 } : UNKNOWN_WALLPAPER))
    await new Promise(resolve => setTimeout(resolve, 0))
    disconnect()
    return seesThrough(onWallpaper, system)
  }
  expect(await show(false)).toBe(false)
  expect(await show(true)).toBe(true)
  expect(seesThrough(onWallpaper, { ...system, paintsWallpaper: false })).toBe(false)
})

it('counts on any color when the windows behind show, and only where the system can', () => {
  const system = { platform: 'win32', appVersion: '', home: '', transparentWindow: false, paintsWallpaper: true, blursWindows: true, keepsBlur: true, embedsPages: true } as const
  const dark = { darkest: 0, brightest: .1 }
  const windows = { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_SETTINGS.appearance, glassShows: 'windows' as const } }
  expect(behind(windows, system, dark)).toEqual(UNKNOWN_WALLPAPER)
  expect(behind(windows, { ...system, blursWindows: false }, dark)).toBe(dark)
  expect(behind(onWallpaper, system, dark)).toBe(dark)
})
