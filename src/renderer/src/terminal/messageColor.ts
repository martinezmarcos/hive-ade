import { contrastRatio, luminance, rgbHue, type RGB } from '../state/color'
import { rgbHex, worstSurface } from '../state/glass'

export type MessageBackdrop = { darkest: RGB; brightest: RGB }

function softTint(hue: number, lightness: number): RGB {
  const amplitude = Math.min(lightness, 1 - lightness) * .15
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12
    return Math.round(255 * (lightness - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [channel(0), channel(8), channel(4)]
}

/** Polarity comes from Claude. Contrast is measured against the foreground
 * actually rendered by xterm, using the worst possible composited backdrop. */
export function messageColor(original: RGB, shell: RGB, accent: RGB, backdrop: MessageBackdrop, foregrounds: RGB[], wallpaperHue?: number) {
  if (!foregrounds.length) return undefined
  const dark = contrastRatio([255, 255, 255], original) >= contrastRatio([0, 0, 0], original)
  const hue = rgbHue(accent) ?? wallpaperHue ?? rgbHue(shell) ?? 210
  const range = { darkest: luminance(backdrop.darkest), brightest: luminance(backdrop.brightest) }
  const readable = (worst: RGB) => {
    const worstLum = luminance(worst)
    return foregrounds.every(fg => (dark ? luminance(fg) > worstLum : luminance(fg) < worstLum) && contrastRatio(fg, worst) >= 4.5)
  }
  // Start with a visible glass veil like the sidebar's selected surface.
  // The hairline provides separation even when the pane and tint are alike.
  // Only depart from the preferred lightness if no opacity can make it readable.
  const preferred = dark ? 10 : 94
  for (let level = preferred; level >= 0 && level <= 100; level += dark ? -1 : 1) {
    const target = softTint(hue, level / 100)
    for (let alpha = Math.ceil(.45 * 255); alpha <= 255; alpha++) {
      const opacity = alpha / 255
      const worst = worstSurface(target, range, opacity, !dark)
      if (readable(worst)) return { color: target, opacity, css: rgbHex(target) + alpha.toString(16).padStart(2, '0') }
      if (alpha === Math.ceil(.45 * 255) && !readable(target)) break
    }
  }
  return undefined
}
