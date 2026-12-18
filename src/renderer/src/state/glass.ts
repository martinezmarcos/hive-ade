import { contrastRatio, luminance, mixRgb, rgbFromHex, type RGB } from './color'
import type { WallpaperMeasure } from './wallpaper'

export const DARK_TEXT = ['#f5f6f7', '#eceef0', '#fff0c4', '#f8f0ff', '#efffe9', '#fff1df', '#eaf5ff', '#fff5dc', '#edfffd']
export const LIGHT_TEXT = ['#101214', '#181a1c', '#4d2d00', '#482065', '#183e25', '#4d2b00', '#173666', '#4d215f', '#0f393f']

const STATE_COLORS = {
  dark: { working: '#38bda5', needs: '#f079af', failed: '#eb786d', pull: '#ae91ef', added: '#83ca6b' },
  light: { working: '#087c70', needs: '#ba2864', failed: '#b52b24', pull: '#734bc5', added: '#387f30' }
}

export type StateColor = keyof typeof STATE_COLORS.dark

function tintForContrast(base: RGB, ink: RGB, background: RGB, target: number) {
  for (let strength = 0; strength <= 100; strength++) {
    const candidate = mixRgb(ink, base, strength / 100).map(Math.round) as RGB
    if (contrastRatio(candidate, background) >= target) return candidate
  }
  return ink
}

export function stateColors(light: boolean, ink: RGB, background: RGB) {
  const palette = STATE_COLORS[light ? 'light' : 'dark']
  return (Object.keys(palette) as StateColor[]).map(name => {
    const base = rgbFromHex(palette[name])
    return { name, mark: tintForContrast(base, ink, background, 3), text: tintForContrast(base, ink, background, 4.5) }
  })
}

export function shellRgb(light: boolean, accent: string, hue: number, saturation: number): RGB {
  const level = light ? .92 : .05
  const amplitude = Math.min(level, 1 - level) * saturation / 100
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12
    return 255 * (level - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
  }
  return mixRgb(rgbFromHex(accent), [channel(0), channel(8), channel(4)], light ? .09 : .04)
}

const grey = (value: number) => 255 * (value <= .0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - .055)
const neutral = (n: number): RGB => [n, n, n]

/** Bound the composited luminance using the wallpaper's luminance alone.
 * Using the extreme channel of the tint keeps the bound conservative for colored wallpaper. */
export function worstSurface(shell: RGB, wallpaper: WallpaperMeasure, alpha: number, light: boolean): RGB {
  if (!light) return mixRgb(neutral(Math.max(...shell)), neutral(grey(wallpaper.brightest)), alpha)
  // With a light tint, luminance after compositing is concave in the
  // wallpaper's linear channels. Its minimum lies on the vertices of the
  // fixed-luminance plane in the RGB cube (two channels are 0 or 1).
  const weights = [.2126, .7152, .0722]
  let minimum = 1
  for (let free = 0; free < 3; free++) {
    const fixed = [0, 1, 2].filter(i => i !== free)
    for (const a of [0, 1]) for (const b of [0, 1]) {
      const linear: RGB = [0, 0, 0]
      linear[fixed[0]!] = a
      linear[fixed[1]!] = b
      const remaining = (wallpaper.darkest - a * weights[fixed[0]!]! - b * weights[fixed[1]!]!) / weights[free]!
      if (remaining < -1e-9 || remaining > 1 + 1e-9) continue
      linear[free] = Math.max(0, Math.min(1, remaining))
      minimum = Math.min(minimum, luminance(mixRgb(shell, linear.map(grey) as RGB, alpha)))
    }
  }
  return neutral(grey(minimum))
}

export function glassPalette(light: boolean, alpha: number, shell: RGB, wallpaper: WallpaperMeasure) {
  const colors = (light ? LIGHT_TEXT : DARK_TEXT).map(rgbFromHex)
  const ink = colors[0]!
  const unknown = { darkest: 0, brightest: 1 }
  // Combine the surface, smoke and ink veils before finding the worst
  // possible wallpaper color. This avoids assuming a saturated cell is grey.
  const at = (total: number, veil: number, measure: WallpaperMeasure) => {
    const combined = total * (1 - veil) + veil
    const tint = combined ? mixRgb(ink, shell, veil / combined) : shell
    return worstSurface(tint, measure, combined, light)
  }
  // Hover is an ink veil; the selected veil improves contrast and does
  // not stack with hover. Diff highlights use a smaller independent wash.
  const adverseVeil = light ? .05 : .06
  const passes = (background: RGB, target: number) => colors.every(color => contrastRatio(color, background) >= target)
  const search = (surface: number, measure: WallpaperMeasure, target: number, extra = (_background: RGB) => true) => {
    let low = 0, high = 1000
    while (low < high) {
      const step = Math.floor((low + high) / 2)
      const total = surface + (1 - surface) * step / 1000
      const background = at(total, adverseVeil, measure)
      if (passes(background, target) && extra(background)) high = step
      else low = step + 1
    }
    return low / 1000
  }
  const smoke = search(alpha, wallpaper, 4.5)
  const preferred = search(alpha, wallpaper, 5)
  const chosen = smoke === 0 || preferred - smoke > .02 ? smoke : preferred
  const total = alpha + (1 - alpha) * chosen
  const background = at(total, 0, wallpaper)
  const textBackground = at(total, adverseVeil, wallpaper)
  const solidBackground = at(1, adverseVeil, unknown)
  // A modal cannot become lighter (or darker) than its fully opaque shell.
  const stateBackground = (light ? luminance(textBackground) < luminance(solidBackground) : luminance(textBackground) > luminance(solidBackground)) ? textBackground : solidBackground
  const states = stateColors(light, ink, stateBackground)
  const modal = search(0, unknown, 4.5, bg => states.every(state => contrastRatio(state.text, bg) >= 4.5 && contrastRatio(state.mark, bg) >= 3))
  const modalBackground = at(modal, adverseVeil, unknown)
  const contrastBackground = (light ? luminance(textBackground) < luminance(modalBackground) : luminance(textBackground) > luminance(modalBackground)) ? textBackground : modalBackground
  return { smoke: chosen, background, modal, ink, contrastBackground, states }
}

export function rgbHex(rgb: RGB) {
  return '#' + rgb.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')
}
