import type { ITheme } from '@xterm/xterm'
import { contrastRatio, mixRgb, type RGB } from '../state/color'

/** RGB of the light surface with a card veil, at minimum glass opacity over black.
 * xterm uses the RGB for its contrast calculation even when the alpha is zero. */
export const LIGHT_CONTRAST_BACKGROUND = '#b0b0b0'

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

export function terminalTheme(appLight: boolean, setting: string): { hostBackground: string; minimumContrastRatio: number; theme: ITheme } {
  const light = appLight || setting === 'hive-light'
  return {
    hostBackground: !appLight && light ? '#f5f5f5' : 'transparent',
    minimumContrastRatio: light ? 4.5 : 1,
    theme: {
      background: light ? LIGHT_CONTRAST_BACKGROUND + '00' : '#00000000',
      overviewRulerBorder: '#00000000',
      foreground: light ? '#24282d' : '#e7e9ec',
      cursor: light ? '#414953' : '#b8bec5',
      selectionBackground: light ? '#8baec99c' : '#7597be78',
      ...(light ? LIGHT_ANSI : { green: '#91cba5', cyan: '#c3c8cf', brightCyan: '#e7e9ec' })
    }
  }
}

/** Mix a dim glyph with its reference background, then darken just enough
 * to meet the light terminal's contrast requirement. xterm packs RGBA as RRGGBBAA. */
export function dimForegroundColor(foreground: number, background: number) {
  const rgb = (rgba: number): RGB => [rgba >>> 24, (rgba >>> 16) & 255, (rgba >>> 8) & 255]
  const bg = rgb(background)
  const mixed = mixRgb(rgb(foreground), bg, .5)
  const scaled = (factor: number): RGB => [
    Math.round(mixed[0] * factor / 255),
    Math.round(mixed[1] * factor / 255),
    Math.round(mixed[2] * factor / 255)
  ]
  let low = 0, high = 255
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (contrastRatio(scaled(middle), bg) >= 4.5) low = middle
    else high = middle - 1
  }
  const [r, g, b] = scaled(low)
  return {
    css: '#' + [r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join(''),
    rgba: ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0
  }
}
