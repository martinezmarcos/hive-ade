import { useEffect, useState, type CSSProperties } from 'react'
import type { Settings } from '@shared/contract'
import { contrastRatio, luminance, mixRgb, rgbFromHex, type RGB } from './color'

export function textOnAccent(accent: string) {
  return luminance(rgbFromHex(accent)) > Math.sqrt(0.05 * 1.05) - 0.05 ? '#000000' : '#ffffff'
}

export function surfaceAlpha(opacity: number, light: boolean, solid: boolean) {
  // Clear glass over a bright desktop leaves no text colour that can be read, not even white.
  return solid ? 1 : light ? 0.75 + 0.25 * opacity : 0.7 + 0.3 * opacity
}

// Match the dark shell's HSL tint and 9% accent mix in CSS.
function darkShell(accent: string, hue: number, saturation: number): RGB {
  const lightness = .05
  const amplitude = lightness * saturation / 100
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12
    return 255 * (lightness - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
  }
  return mixRgb(rgbFromHex(accent), [channel(0), channel(8), channel(4)], .09)
}

// A white desktop gives the dark theme its worst contrast. Find the
// smallest whole-percent shell backing for the requested ink veil.
export function updateBaseAlpha(alpha: number, accent: string, hue: number, saturation: number, veil = .12) {
  const ink = rgbFromHex('#f5f6f7')
  const shell = darkShell(accent, hue, saturation)
  const surface = mixRgb(shell, [255, 255, 255], alpha)
  for (let backing = 0; backing <= 100; backing++) {
    const button = mixRgb(ink, mixRgb(shell, surface, backing / 100), veil)
    const rounded: RGB = [Math.ceil(button[0]), Math.ceil(button[1]), Math.ceil(button[2])]
    if (contrastRatio(ink, rounded) >= 4.5) return backing / 100
  }
  return 1
}

export function accentStrength(accent: string, light: boolean) {
  const color = rgbFromHex(accent)
  if (!light) {
    const shell = mixRgb(color, [12.75, 12.75, 12.75], .09)
    const surface = mixRgb(shell, [255, 255, 255], surfaceAlpha(.15, false, false))
    let strength = luminance(color) > .30 ? 68 : 35
    while (strength > 0 && contrastRatio(mixRgb(color, rgbFromHex('#f5f6f7'), strength / 100), surface) < 4.5) strength--
    return strength
  }
  // Preserve the approved white accent. For other accents, use as much color
  // as the minimum-opacity glass and nested hover can support.
  if (color.every(channel => channel === 255)) return 10
  const ink = rgbFromHex('#101214')
  const shell = mixRgb(color, [234.6, 234.6, 234.6], .09)
  const surface = mixRgb(shell, [0, 0, 0], surfaceAlpha(.15, true, false))
  const tile = mixRgb(ink, surface, .06)
  const hover = mixRgb(ink, tile, .10)
  for (let strength = 68; strength > 0; strength--) {
    if (contrastRatio(mixRgb(color, ink, strength / 100), hover) >= 4.5) return strength
  }
  return 0
}

export function useAppearance(s: Settings, transparent: boolean) {
  const [systemLight, setLight] = useState(() => matchMedia('(prefers-color-scheme: light)').matches)
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: light)'),
      change = () => setLight(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  const a = s.appearance,
    t = s.terminal,
    light = a.theme === 'light' || (a.theme === 'system' && systemLight)
  const solid = a.material === 'solid' || a.reduceEffects || !transparent
  const alpha = surfaceAlpha(a.surfaceOpacity, light, solid)
  return {
    light,
    style: {
      '--hue': a.tintHue,
      '--sat': a.tintSaturation + '%',
      '--accent': a.accent,
      '--on-accent': textOnAccent(a.accent),
      '--accent-strength': accentStrength(a.accent, light) + '%',
      '--surface-alpha': alpha,
      '--update-base-alpha': light || solid ? 0 : updateBaseAlpha(alpha, a.accent, a.tintHue, a.tintSaturation),
      '--update-hover-base-alpha': light || solid ? 0 : updateBaseAlpha(alpha, a.accent, a.tintHue, a.tintSaturation, .14),
      '--panel-alpha': solid ? 1 : a.panelOpacity,
      '--modal-alpha': alpha,
      '--blur': (solid ? 0 : a.blur) + 'px',
      '--ui-font': '"' + a.uiFont + '", "SF Pro Text", -apple-system, "Inter Variable", system-ui, sans-serif',
      '--size': a.uiFontSize + 'px',
      '--mono': '"' + t.fontFamily.replace(/"/g, '') + '", ui-monospace, "Cascadia Mono", Consolas, monospace',
      '--mono-size': t.fontSize - 1 + 'px',
      '--mono-line': Math.max(1.35, t.lineHeight + 0.25),
      '--pad': t.padding + 'px',
      '--inactive': t.inactivePaneOpacity,
      '--term-alpha': t.backgroundOpacity,
      '--row-height': a.density === 'compact' ? '24px' : '30px'
    } as CSSProperties
  }
}
