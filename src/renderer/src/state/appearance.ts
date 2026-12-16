import { useEffect, useState, type CSSProperties } from 'react'
import type { Settings } from '@shared/contract'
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
