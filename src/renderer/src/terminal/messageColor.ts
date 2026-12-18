import { contrastRatio, luminance, mixRgb, rgbHue, type RGB } from '../state/color'
import { rgbHex, worstSurface } from '../state/glass'

export type MessageBackdrop = { darkest: RGB; brightest: RGB }

const BLACK: RGB = [0, 0, 0]
const WHITE: RGB = [255, 255, 255]

function hueColor(hue: number): RGB {
  const channel = (n: number) => {
    const k = (n + hue / 60) % 6
    return 255 * (1 - Math.max(0, Math.min(k, 4 - k, 1)))
  }
  return [channel(5), channel(3), channel(1)]
}

function tintedLuminance(hue: number, target: number): RGB {
  const chromatic = hueColor(hue)
  const base = mixRgb(chromatic, [128, 128, 128], .8)
  const pole = luminance(base) > target ? BLACK : WHITE
  let low = 0, high = 1
  for (let i = 0; i < 16; i++) {
    const middle = (low + high) / 2
    const color = mixRgb(base, pole, middle)
    if (pole === BLACK ? luminance(color) < target : luminance(color) > target) low = middle
    else high = middle
  }
  return mixRgb(base, pole, low).map(Math.round) as RGB
}

/** Keep the contrast xterm calculated against the original explicit cell.
 * The box follows that cell's polarity even when Hive uses the other theme.
 * The tint stays near its original luminance so dark boxes are distinguishable
 * against dark panes; a stronger alpha is used over the opposite wallpaper. */
export function messageColor(original: RGB, shell: RGB, accent: RGB, backdrop: MessageBackdrop, wallpaperHue?: number) {
  const dark = contrastRatio(WHITE, original) >= contrastRatio(BLACK, original)
  const originalLum = luminance(original)
  const foreground = dark ? WHITE : BLACK
  const opposite = dark ? BLACK : WHITE
  if (contrastRatio(foreground, original) < 4.5 || contrastRatio(opposite, original) >= 4.5) return undefined
  const hue = rgbHue(accent) ?? wallpaperHue ?? rgbHue(shell) ?? 210
  const target = tintedLuminance(hue, dark ? originalLum * .85 : originalLum + (1 - originalLum) * .15)
  const darkest = luminance(backdrop.darkest), brightest = luminance(backdrop.brightest)
  for (let alpha = 166; alpha <= 255; alpha++) {
    const opacity = alpha / 255
    // Luminance is convex in sRGB, giving a safe upper bound for dark
    // boxes. For light boxes use the lower bound over possible wallpaper hues.
    const worst = dark ? opacity * luminance(target) + (1 - opacity) * brightest
      : luminance(worstSurface(target, { darkest, brightest }, opacity, true))
    if (dark ? worst <= originalLum : worst >= originalLum) {
      return { color: target, opacity, css: rgbHex(target) + alpha.toString(16).padStart(2, '0') }
    }
  }
  return undefined
}
