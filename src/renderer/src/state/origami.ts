import type { BotFace } from '@shared/contract'

/** One side of a fold: its corners, how much light it gets, and whether it can show the back of the paper. */
type Fold = [points: string, light: number, back?: 1]
/** In a square of 64. Only the left half, unless `whole`: the right one is the same with less light. `eyes` are on the left too. */
type Model = { folds: Fold[]; eyes: [number, number]; whole?: true }

const FOOT: Fold[] = [['15,51 32,51 32,55 13,55', .62], ['13,55 32,55 32,62 9,62', .95, 1]]
export const MODELS: Record<BotFace['shape'], Model> = {
  cat: { folds: [['10,5 26,19 8,31', .98], ['10,5 26,19 17,25', .62, 1], ['26,19 32,18 32,42 8,31', .86], ['8,31 32,42 20,56 6,43', .74], ['32,42 32,59 20,56', .95, 1]], eyes: [20.5, 33.5] },
  fox: { folds: [['6,3 25,20 7,31', .92], ['6,3 25,20 15,25', .55, 1], ['25,20 32,22 32,45 19,37 7,31', .8], ['7,31 19,37 32,61 10,44', 1, 1], ['19,37 32,45 32,61', .66]], eyes: [22, 34] },
  rabbit: { folds: [['18,2 24,4 29,28 23,28', .7], ['18,2 23,28 17,28 14,10', .98, 1], ['17,28 32,27 32,46 11,40', .86], ['11,40 32,46 23,60', .7], ['32,46 32,62 23,60', .95, 1]], eyes: [22, 38] },
  bear: { folds: [['7,14 14,6 23,9 24,18 10,26', .95], ['12,15 16,11 21,13 20,19 13,22', .55, 1], ['24,16 32,15 32,36 24,41 8,32 10,26', .84], ['8,32 24,41 22,57 11,49', .7], ['24,41 32,36 32,59 22,57', 1, 1]], eyes: [20.5, 31.5] },
  owl: { folds: [['7,4 27,19 9,29', .95], ['27,19 32,25 32,34 20,25 9,29', .66], ['20,25 32,34 29,42 19,45 10,38 9,29', 1, 1], ['9,29 10,38 19,45 24,60 12,52', .7], ['19,45 29,42 32,50 32,62 24,60', .84], ['32,34 27.5,39 32,49', .42]], eyes: [20.5, 35] },
  frog: { folds: [['8,16 15,7 25,10 27,20 8,26', .98], ['27,20 32,20 32,39 3,39 8,26', .82], ['3,39 32,39 32,58 14,55', .7, 1], ['3,39 32,39 32,42 6,42.5', .46]], eyes: [17.5, 17] },
  elephant: { folds: [['3,14 18,10 21,37 11,48 2,34', .98], ['3,14 18,10 15,28 2,34', .8, 1], ['18,10 32,7 32,30 21,37', .88], ['21,37 32,30 32,46 25,47', .7], ['25,47 32,46 32,62 26,62', .92]], eyes: [25, 27] },
  dog: { folds: [['21,11 7,17 3,40 12,50 18,31', .68], ['21,11 7,17 9,34 18,31', .5], ['21,11 32,9 32,36 18,31', .88], ['18,31 32,36 24,43 15,44', .76], ['24,43 32,36 32,61 21,58 15,44', 1, 1]], eyes: [24, 29] },
  mouse: { folds: [['3,16 10,5 21,6 26,17 18,29 6,27', .97], ['9,16 13,11 19,12 21,18 17,23 10,22', .55, 1], ['26,17 32,20 32,42 12,33 18,29', .84], ['12,33 32,42 32,62', .7]], eyes: [22.5, 34] },
  deer: { folds: [['12,1 16,1 25,20 20,21', .95], ['4,8 7,5.5 19,14 20,18', .7], ['4,20 20,21 18,29', .9], ['7,21.5 20,22 18,27', .55, 1], ['20,21 32,18 32,42 17,31', .86], ['17,31 32,42 25,57', .72], ['32,42 32,62 25,57', .97, 1]], eyes: [23, 32] },
  lion: { folds: [['32,2 17,6 22,18 32,15', .7], ['17,6 4,20 16,29 22,18', .56], ['4,20 3,41 15,43 16,29', .72], ['3,41 14,58 23,53 15,43', .5], ['14,58 32,63 32,55 23,53', .62], ['22,18 32,15 32,40 16,29', .95], ['16,29 32,40 23,53 15,43', .84], ['32,40 32,55 23,53', 1, 1]], eyes: [23, 31] },
  penguin: { folds: [['32,4 17,9 9,27 20,25 32,33', .8], ['9,27 9,46 21,60 24,48 14,38 20,25', .58], ['20,25 32,33 32,38 25,41 24,48 14,38', 1, 1], ['24,48 25,41 32,49 32,63 21,60', .86, 1], ['32,38 25,41 32,49', .4]], eyes: [22, 34] },
  king: { folds: [['29.5,1 32,1 32,17 29.5,17', .98], ['25,5.5 32,5.5 32,10 25,10', .98], ['9,20 21,14 32,18 32,29', .92], ['9,20 32,29 32,41 17,41', .74], ['17,41 32,41 32,45 15,45', .5, 1], ['19,45 32,45 32,51 17,51', .82], ...FOOT], eyes: [23.5, 31.5] },
  queen: { folds: [['5,10 18,27 14,33', .96], ['18,4 26,23 18,27', .72], ['32,1 32,25 26,23', .95], ['14,33 18,27 26,23 32,25 32,41 18,41', .82], ['18,41 32,41 32,45 15,45', .5, 1], ['19,45 32,45 32,51 17,51', .86], ...FOOT], eyes: [24.5, 33] },
  rook: { folds: [['11,5 19,5 19,11 26,11 26,5 32,5 32,20 11,20', .95], ['11,20 32,20 32,25 17,25', .5, 1], ['17,25 32,25 32,51 14,51', .8], ...FOOT], eyes: [25, 34] },
  bishop: { folds: [['32,1 28,5 32,9', .98], ['32,9 21,21 32,28', .95], ['21,21 18,31 23,39 32,40 32,28', .74], ['23,39 32,40 32,44 16,44', .5, 1], ['21,44 32,44 32,51 17,51', .84], ...FOOT], eyes: [25, 30.5] },
  knight: {
    whole: true, eyes: [27.5, 22.5],
    folds: [['36,2 45,15 34,13', .7], ['36,2 30,13 34,13', .98], ['34,13 21,20 28,29 41,24', .94], ['21,20 6,33 20,35 28,29', 1, 1], ['6,33 9,41 20,42 20,35', .74], ['20,35 20,42 31,37 28,29', .58], ['28,29 41,24 38,51 17,51 31,37', .82], ['34,13 45,15 55,31 41,24', .66], ['41,24 55,31 54,51 38,51', .48], ['15,51 50,51 51,55 13,55', .56], ['13,55 32,55 32,62 9,62', .95, 1], ['32,55 51,55 55,62 32,62', .68, 1]]
  },
  pawn: { folds: [['32,6 22,10 18,21 32,22', .95], ['18,21 23,32 32,34 32,22', .74], ['21,33 32,34 32,39 17,39', .5, 1], ['23,39 32,39 32,51 17,51', .84], ...FOOT], eyes: [25.5, 21.5] }
}

type RGB = [number, number, number]
type HSL = [number, number, number]
function toHsl(hex: string): HSL {
  const n = Number.parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] as RGB
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const light = (max + min) / 2
  const span = max - min
  if (!span) return [0, 0, light]
  const hue = max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4
  return [hue / 6, span / (1 - Math.abs(2 * light - 1)), light]
}
function toRgb([hue, s, l]: HSL): RGB {
  const part = (n: number) => {
    const k = (n + hue * 12) % 12
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [part(0), part(8), part(4)]
}
const toHex = (rgb: RGB) => '#' + rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')
const fromHex = (hex: string): RGB => toRgb(toHsl(hex))
const mix = (a: RGB, b: RGB, t: number) => a.map((v, i) => v + (b[i]! - v) * t) as RGB
const turn = (hue: number, to: number, by: number) => (hue + ((((to - hue + 1.5) % 1) - .5) * by) + 1) % 1
const clamp = (v: number) => Math.min(1, Math.max(0, v))

/** The color a sheet goes to: a step around the wheel towards violet, or towards blue from there. */
export function secondColor(color: string): string {
  const [hue, s, l] = toHsl(color)
  const violet = .735
  const away = ((violet - hue + 1.5) % 1) - .5
  const next = Math.abs(away) < .07 ? hue - .11 : hue + Math.sign(away) * Math.min(.085, Math.abs(away))
  return toHex(toRgb([(next + 1) % 1, clamp(s * .78), clamp(l * .87)]))
}

/** Paper by a window: shade goes to blue and light goes to yellow. */
function lit(color: RGB, light: number): RGB {
  const [hue, s, l] = toHsl(toHex(color))
  const k = light - .62
  const by = Math.min(1, Math.abs(k) * 1.6) * .16
  return toRgb([turn(hue, k < 0 ? .66 : .13, by), clamp(s * (k < 0 ? 1.05 : .98)), clamp(k < 0 ? l * (1 + k * .95) : l + (1 - l) * k * 1.05)])
}

/** Every side of the folded sheet with its color, from the back to the front. */
export function foldFace({ shape, paper, color }: Pick<BotFace, 'shape' | 'paper' | 'color'>): { points: string; fill: string }[] {
  const { folds, whole } = MODELS[shape]
  const first = fromHex(color)
  const second = fromHex(secondColor(color))
  return (whole ? [false] : [false, true]).flatMap(right => folds.map(([text, light, back]) => {
    const points = text.split(' ').map(p => p.split(',').map(Number) as [number, number])
    const at = clamp((light - .4) / .6 * .92 + .06) * (right ? .7 : 1)
    const [x, y] = [0, 1].map(i => points.reduce((sum, p) => sum + p[i]!, 0) / points.length) as [number, number]
    const side = whole ? (x > 36 ? .18 : 0) : right ? .18 : 0
    const fill = paper === 'two-sided' && back ? mix([.62, .62, .7], [1, .985, .95], Math.min(1, .25 + at * .8))
      : lit(paper === 'blend' ? mix(first, second, clamp((y - 12) / 44 * .85 + side)) : first, at)
    return { points: points.map(([px, py]) => `${right ? 64 - px : px},${py}`).join(' '), fill: toHex(fill) }
  }))
}
