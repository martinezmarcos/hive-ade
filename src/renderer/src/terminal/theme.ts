import type { ITheme } from '@xterm/xterm'
import { contrastRatio, mixRgb, type RGB } from '../state/color'

const LIGHT_ANSI = {
  black: '#181a1d', brightBlack: '#3d4248',
  red: '#77241e', brightRed: '#801913',
  green: '#16482e', brightGreen: '#244b28',
  yellow: '#5f3907', brightYellow: '#663500',
  blue: '#203e73', brightBlue: '#1c4176',
  magenta: '#602c78', brightMagenta: '#622278',
  cyan: '#3a4149', brightCyan: '#24282d',
  white: '#3c4248', brightWhite: '#2c3035'
}

export function terminalTheme(appLight: boolean, setting: string, reference: string): { hostBackground: string; minimumContrastRatio: number; theme: ITheme } {
  const light = appLight || setting === 'hive-light'
  return {
    hostBackground: !appLight && light ? '#f5f5f5' : 'transparent',
    minimumContrastRatio: 4.5,
    theme: {
      background: (!appLight && light ? '#f5f5f5' : reference) + '00',
      overviewRulerBorder: '#00000000',
      foreground: light ? '#24282d' : '#e7e9ec',
      cursor: light ? '#414953' : '#b8bec5',
      selectionBackground: light ? '#8baec933' : '#7597be33',
      ...(light ? LIGHT_ANSI : { green: '#91cba5', cyan: '#c3c8cf', brightCyan: '#e7e9ec' })
    }
  }
}

/** Mix a dim glyph with its reference background, then adjust toward the appropriate contrast pole
 * just enough to meet the terminal's contrast requirement. xterm packs RGBA as RRGGBBAA. */
export function dimForegroundColor(foreground: number, background: number) {
  const rgb = (rgba: number): RGB => [rgba >>> 24, (rgba >>> 16) & 255, (rgba >>> 8) & 255]
  const bg = rgb(background)
  const mixed = mixRgb(rgb(foreground), bg, .5)
  const target: RGB = contrastRatio([255, 255, 255], bg) >= contrastRatio([0, 0, 0], bg) ? [255, 255, 255] : [0, 0, 0]
  let low = 0, high = 255
  const scaled = (factor: number) => mixRgb(target, mixed, factor / 255).map(Math.round) as RGB
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (contrastRatio(scaled(middle), bg) >= 4.5) high = middle
    else low = middle + 1
  }
  const [r, g, b] = scaled(low)
  return {
    css: '#' + [r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join(''),
    rgba: ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0
  }
}
