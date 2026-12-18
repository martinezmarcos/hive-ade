import type { IBufferCell, Terminal } from '@xterm/xterm'
import { blankMessageNeighbour, messageBoxBounds, messageBoxHorizontalBounds, scanMessageGroups } from './messageGroups'
import { rgbFromHex, type RGB } from '../state/color'
import { messageColor, type MessageBackdrop } from './messageColor'

export type MessageBoxes = ReturnType<typeof createMessageBoxes>

export function createMessageBoxes(term: Terminal, host: HTMLElement, frame: HTMLElement, enabled: () => boolean) {
  const rectangles = new Map<number, number>()
  const elements: HTMLDivElement[] = []
  const layer = document.createElement('div')
  layer.className = 'terminal-message-boxes'
  layer.setAttribute('aria-hidden', 'true')
  let screen: HTMLElement | null = null
  let groups: { top: number; bottom: number; clippedTop: boolean; clippedBottom: boolean; blankAbove: boolean; blankBelow: boolean; color: string }[] = []
  let shell: RGB = [12, 12, 12], accent: RGB = [76, 157, 248]
  let backdrop: MessageBackdrop = { darkest: [0, 0, 0], brightest: [255, 255, 255] }
  let wallpaperHue: number | undefined
  let lastColor: number | undefined
  function configure(nextShell: RGB, nextAccent: string, nextBackdrop: MessageBackdrop, nextWallpaperHue?: number) {
    shell = nextShell; accent = rgbFromHex(nextAccent); backdrop = nextBackdrop; wallpaperHue = nextWallpaperHue
  }
  function prepare(resolveForeground?: (cell: IBufferCell) => RGB) {
    const previous = new Map(rectangles)
    rectangles.clear()
    groups = []
    screen = host.querySelector('.xterm-screen')
    if (!screen || !enabled()) {
      lastColor = undefined
      return previous.size > 0
    }
    if (layer.parentElement !== frame) frame.prepend(layer)
    const scanned = scanMessageGroups(term, lastColor)
    lastColor = scanned.lastColor
    for (const group of scanned.groups) {
      const original = rgbFromHex('#' + group.background.toString(16).padStart(6, '0'))
      const top = Math.max(0, group.start), bottom = Math.min(term.rows, group.end)
      if (!resolveForeground) continue
      const buffer = term.buffer.active
      const cell = buffer.getNullCell()
      const colors = new Map<string, RGB>()
      // Measure visible glyphs only. Blank padding does not constrain the veil.
      for (let row = top; row < bottom; row++) {
        const line = buffer.getLine(buffer.viewportY + row)
        for (let x = 0; line && x < term.cols; x++) {
          const glyph = line.getCell(x, cell)
          if (!glyph || glyph.isInvisible() || (!glyph.getChars().trim() && !glyph.isUnderline() && !glyph.isStrikethrough() && !glyph.isOverline())) continue
          const key = [glyph.getFgColorMode(), glyph.getFgColor(), glyph.isBold(), glyph.isDim()].join('/')
          if (!colors.has(key)) colors.set(key, resolveForeground(glyph))
        }
      }
      const paint = messageColor(original, shell, accent, backdrop, [...colors.values()], wallpaperHue)
      if (!paint) continue
      groups.push({
        top, bottom, clippedTop: group.clippedTop === true || group.start < 0, clippedBottom: group.end > term.rows,
        blankAbove: blankMessageNeighbour(term, top - 1), blankBelow: blankMessageNeighbour(term, bottom), color: paint.css
      })
      for (let y = top; y < bottom; y++) rectangles.set(y, group.background)
    }
    return previous.size !== rectangles.size || [...rectangles].some(([row, color]) => previous.get(row) !== color)
  }
  function render() {
    if (!layer.isConnected || !screen) return
    // The layer is outside the clipped xterm host. Measure the real cell grid
    // every render, including any fractional pixels left over after fitting.
    const frameRect = frame.getBoundingClientRect()
    const screenRect = screen.getBoundingClientRect()
    const zoom = frame.currentCSSZoom || 1
    const screenHeight = screenRect.height / zoom
    const height = screenHeight / term.rows
    const horizontal = messageBoxHorizontalBounds(frameRect.width / zoom, (screenRect.left - frameRect.left) / zoom, screenRect.width / zoom)
    layer.style.top = (screenRect.top - frameRect.top) / zoom + 'px'
    layer.style.height = screenHeight + 'px'
    groups.forEach((group, i) => {
      let box = elements[i]
      if (!box) {
        box = document.createElement('div')
        layer.append(box); elements.push(box)
      }
      box.hidden = false
      const bounds = messageBoxBounds(group.top, group.bottom, height, group.clippedTop, group.clippedBottom, group.blankAbove, group.blankBelow)
      box.style.top = bounds.top + 'px'
      box.style.height = bounds.height + 'px'
      box.style.left = horizontal.left + 'px'
      box.style.right = horizontal.right + 'px'
      box.style.borderLeftWidth = horizontal.leftBorder ? '1px' : '0'
      box.style.borderRightWidth = horizontal.rightBorder ? '1px' : '0'
      const topRadius = group.clippedTop ? 0 : horizontal.radius
      const bottomRadius = group.clippedBottom ? 0 : horizontal.radius
      box.style.borderRadius = topRadius + 'px ' + topRadius + 'px ' + bottomRadius + 'px ' + bottomRadius + 'px'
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
