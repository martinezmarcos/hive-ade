import { useEffect, useState, type CSSProperties } from 'react'
import type { Settings, SystemInfo } from '@shared/contract'
import { contrastRatio, luminance, mixRgb, rgbFromHex, type RGB } from './color'
import { glassPalette, shellRgb, rgbHex } from './glass'
import { behind, seesThrough, useWallpaper, type WallpaperMeasure } from './wallpaper'

export function textOnAccent(accent: string) {
  return luminance(rgbFromHex(accent)) > Math.sqrt(0.05 * 1.05) - 0.05 ? '#000000' : '#ffffff'
}

export function surfaceAlpha(opacity: number, _light: boolean, solid: boolean) {
  return solid ? 1 : opacity
}

export function updateBaseAlpha(background: RGB, shell: RGB, ink: RGB, veil = .12) {
  for (let backing = 0; backing <= 100; backing++) {
    if (contrastRatio(ink, mixRgb(ink, mixRgb(shell, background, backing / 100), veil)) >= 4.5) return backing / 100
  }
  return 1
}

export function accentStrength(accent: string, light: boolean, background: RGB) {
  const color = rgbFromHex(accent)
  const ink = rgbFromHex(light ? '#101214' : '#f5f6f7')
  const max = light && color.every(c => c === 255) ? 10 : light || luminance(color) > .30 ? 68 : 35
  for (let strength = max; strength >= 0; strength--) {
    if (contrastRatio(mixRgb(color, ink, strength / 100), background) >= 4.5) return strength
  }
  return 0
}

export function appearanceGlass(s: Settings, light: boolean, transparent: boolean, wallpaper: WallpaperMeasure) {
  const a = s.appearance
  const solid = a.material === 'solid' || a.reduceEffects || !transparent
  const alpha = surfaceAlpha(a.surfaceOpacity, light, solid)
  const shell = shellRgb(light, a.accent, a.tintHue, a.tintSaturation)
  return { alpha, shell, solid, ...glassPalette(light, alpha, shell, wallpaper) }
}

export function useAppearance(s: Settings, system: SystemInfo | null | undefined) {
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
  const wallpaper = behind(s, system, useWallpaper())
  const { alpha, shell, solid, smoke, modal, ink, background, contrastBackground, states } = appearanceGlass(s, light, seesThrough(s, system), wallpaper)
  return {
    light,
    solid,
    style: {
      '--hue': a.tintHue,
      '--sat': a.tintSaturation + '%',
      '--accent': a.accent,
      '--on-accent': textOnAccent(a.accent),
      '--accent-strength': accentStrength(a.accent, light, contrastBackground) + '%',
      ...Object.fromEntries(states.flatMap(state => [['--state-' + state.name + '-mark', rgbHex(state.mark)], ['--state-' + state.name + '-text', rgbHex(state.text)]])),
      '--surface-alpha': alpha,
      '--smoke': smoke,
      '--terminal-reference': rgbHex(background),
      '--update-base-alpha': light || solid ? 0 : updateBaseAlpha(background, shell, ink),
      '--update-hover-base-alpha': light || solid ? 0 : updateBaseAlpha(background, shell, ink, .14),
      '--panel-alpha': solid ? 1 : a.panelOpacity,
      '--modal-alpha': solid || a.blur === 0 ? 1 : modal,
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
