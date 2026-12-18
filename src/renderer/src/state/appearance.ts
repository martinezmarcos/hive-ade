import { useEffect, useState, type CSSProperties } from 'react'
import type { Settings } from '@shared/contract'
function luminance(hex: string) {
  const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
  const [r, g, b] = channels.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

export function textOnAccent(accent: string) {
  return luminance(accent) > Math.sqrt(0.05 * 1.05) - 0.05 ? '#000000' : '#ffffff'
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
  return {
    light,
    style: {
      '--hue': a.tintHue,
      '--sat': a.tintSaturation + '%',
      '--accent': a.accent,
      '--on-accent': textOnAccent(a.accent),
      '--accent-strength': (light ? luminance(a.accent) < 0.14 : luminance(a.accent) > 0.30) ? '68%' : light ? '25%' : '35%',
      '--surface-alpha': solid ? 1 : a.surfaceOpacity,
      '--panel-alpha': solid ? 1 : a.panelOpacity,
      '--modal-alpha': solid ? 1 : a.surfaceOpacity,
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
