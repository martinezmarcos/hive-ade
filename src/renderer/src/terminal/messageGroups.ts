import type { Terminal } from '@xterm/xterm'

export type MessageRow = { text: string; background: number | null }
export type MessageGroup = { start: number; end: number; background: number; clippedTop?: true }

/** Rows with a uniform explicit background only, with a prompt at the start.
 * A second prompt starts a new box even when the color is identical. */
export function messageGroups(rows: MessageRow[], viewportStart: number, viewportEnd: number, topColor?: number): MessageGroup[] {
  const groups: MessageGroup[] = []
  let current: MessageGroup | undefined
  if (viewportStart === 0 && topColor !== undefined && rows[0]?.background === topColor && !isPrompt(rows[0].text)) {
    current = { start: 0, end: 0, background: topColor, clippedTop: true }
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    if (row.background === null || row.background !== current?.background || isPrompt(row.text)) {
      if (current && current.end > viewportStart && current.start < viewportEnd) groups.push(current)
      current = row.background !== null && isPrompt(row.text) ? { start: i, end: i + 1, background: row.background } : undefined
    } else if (current) current.end = i + 1
  }
  if (current && current.end > viewportStart && current.start < viewportEnd) groups.push(current)
  return groups
}

const isPrompt = (text: string) => /^[❯›>]/u.test(text)

/** Read the same public buffer API in the browser and headless xterm. */
export function scanMessageGroups(term: Pick<Terminal, 'buffer' | 'cols' | 'rows'>, lastColor?: number) {
  const buffer = term.buffer.active
  let first = buffer.viewportY
  const end = Math.min(buffer.length, buffer.viewportY + term.rows + 1)
  const rows: MessageRow[] = []
  const cell = buffer.getNullCell()
  const readRow = (y: number): MessageRow => {
    const line = buffer.getLine(y)
    const text = line?.translateToString(true) ?? ''
    let color: number | null = null
    if (line && line.length >= term.cols) {
      for (let x = 0; x < term.cols; x++) {
        const current = line.getCell(x, cell)
        if (!current || !current.isBgRGB() || current.isInverse() || (x > 0 && current.getBgColor() !== color)) {
          color = null; break
        }
        color = current.getBgColor()
      }
    }
    return { text, background: color }
  }
  const firstRow = readRow(first)
  rows.push(firstRow)
  if (firstRow.background !== null && !isPrompt(firstRow.text)) {
    while (first > Math.max(0, buffer.viewportY - 200)) {
      const row = readRow(first - 1)
      if (row.background !== firstRow.background) break
      rows.unshift(row)
      first--
      if (isPrompt(row.text)) break
    }
  }
  for (let y = buffer.viewportY + 1; y < end; y++) rows.push(readRow(y))
  const start = buffer.viewportY - first
  const groups = messageGroups(rows, start, start + term.rows, buffer.type === 'alternate' ? lastColor : undefined)
  for (const group of groups) if (!group.clippedTop) lastColor = group.background
  return {
    lastColor,
    groups: groups.map(group => ({ ...group, start: group.start - start, end: group.end - start }))
  }
}

export function blankMessageNeighbour(term: Pick<Terminal, 'buffer' | 'rows' | 'cols'>, row: number) {
  if (row < 0 || row >= term.rows) return false
  const buffer = term.buffer.active
  const line = buffer.getLine(buffer.viewportY + row)
  if (!line || line.translateToString(true).trim()) return false
  const cell = buffer.getNullCell()
  for (let x = 0; x < term.cols; x++) {
    const current = line.getCell(x, cell)
    if (!current || !current.isBgDefault() || current.isInverse() || current.isUnderline() || current.isStrikethrough() || current.isOverline()) return false
  }
  return true
}

export function messageBoxBounds(top: number, bottom: number, rowHeight: number,
  clippedTop: boolean, clippedBottom: boolean, blankAbove: boolean, blankBelow: boolean) {
  const air = Math.min(3, rowHeight / 2)
  const start = top * rowHeight + (clippedTop ? 0 : blankAbove ? -air : 1)
  const end = bottom * rowHeight + (clippedBottom ? 0 : blankBelow ? air : -1)
  return { top: start, height: Math.max(0, end - start) }
}


/** Coordinates in CSS pixels inside the terminal frame, including its
 * margin and the unused space after the last fitted column. */
export function messageBoxHorizontalBounds(frameWidth: number, screenLeft: number, screenWidth: number) {
  const screenRight = screenLeft + screenWidth
  const gap = Math.max(0, Math.min(screenLeft - 7, frameWidth - screenRight))
  const leftAir = Math.max(0, screenLeft - gap)
  const rightAir = Math.max(0, frameWidth - gap - screenRight)
  return {
    left: gap,
    right: gap,
    radius: Math.min(8, leftAir, rightAir),
    leftBorder: leftAir >= 1,
    rightBorder: rightAir >= 1
  }
}
