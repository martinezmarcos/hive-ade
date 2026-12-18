import type { Terminal } from '@xterm/xterm'
import { scanMessageGroups } from './messageGroups'
import { rgbFromHex, type RGB } from '../state/color'
import { messageColor, type MessageBackdrop } from './messageColor'

export type MessageBoxes = ReturnType<typeof createMessageBoxes>

export function createMessageBoxes(term: Terminal, host: HTMLElement, enabled: () => boolean) {
  const rectangles = new Map<number, number>()
  const elements: HTMLDivElement[] = []
  const layer = document.createElement('div')
  layer.className = 'terminal-message-boxes'
  layer.setAttribute('aria-hidden', 'true')
  let screen: HTMLElement | null = null
  let groups: { top: number; bottom: number; clippedTop: boolean; clippedBottom: boolean; color: string }[] = []
  let shell: RGB = [12, 12, 12], accent: RGB = [76, 157, 248]
  let backdrop: MessageBackdrop = { darkest: [0, 0, 0], brightest: [255, 255, 255] }
  let wallpaperHue: number | undefined
  let lastColor: number | undefined
  function configure(nextShell: RGB, nextAccent: string, nextBackdrop: MessageBackdrop, nextWallpaperHue?: number) {
    shell = nextShell; accent = rgbFromHex(nextAccent); backdrop = nextBackdrop; wallpaperHue = nextWallpaperHue
  }
  function prepare() {
    const previous = new Map(rectangles)
    rectangles.clear()
    groups = []
    screen = host.querySelector('.xterm-screen')
    if (!screen || !enabled()) {
      lastColor = undefined
      return previous.size > 0
    }
    if (layer.parentElement !== screen) screen.prepend(layer)
    const scanned = scanMessageGroups(term, lastColor)
    lastColor = scanned.lastColor
    for (const group of scanned.groups) {
      const original = rgbFromHex('#' + group.background.toString(16).padStart(6, '0'))
      const top = Math.max(0, group.start), bottom = Math.min(term.rows, group.end)
      const paint = messageColor(original, shell, accent, backdrop, wallpaperHue)
      if (!paint) continue
      groups.push({ top, bottom, clippedTop: group.clippedTop === true || group.start < 0, clippedBottom: group.end > term.rows, color: paint.css })
      for (let y = top; y < bottom; y++) rectangles.set(y, group.background)
    }
    return previous.size !== rectangles.size || [...rectangles].some(([row, color]) => previous.get(row) !== color)
  }
  function render() {
    if (!layer.isConnected) return
    const height = (screen?.clientHeight ?? 0) / term.rows
    groups.forEach((group, i) => {
      let box = elements[i]
      if (!box) {
        box = document.createElement('div')
        layer.append(box); elements.push(box)
      }
      box.hidden = false
      box.style.top = (group.top * height + (group.clippedTop ? 0 : 1)) + 'px'
      box.style.height = Math.max(0, (group.bottom - group.top) * height - (group.clippedTop ? 0 : 1) - (group.clippedBottom ? 0 : 1)) + 'px'
      box.style.borderRadius = `${group.clippedTop ? 0 : 8}px ${group.clippedTop ? 0 : 8}px ${group.clippedBottom ? 0 : 8}px ${group.clippedBottom ? 0 : 8}px`
      box.style.background = group.color
    })
    for (let i = groups.length; i < elements.length; i++) elements[i]!.hidden = true
  }
  return { configure, prepare, render, rectangles, selectionIntersects(row: number, start: number, end: number) {
    const selected = term.getSelectionPosition()
    if (!selected) return false
    const y = row + term.buffer.active.viewportY
    if (y < selected.start.y || y > selected.end.y) return false
    const left = y === selected.start.y ? selected.start.x : 0
    const right = y === selected.end.y ? selected.end.x : term.cols
    return start < right && end > left
  }, dispose: () => { rectangles.clear(); groups = []; layer.remove() } }
}
