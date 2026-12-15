import type { IBuffer, Terminal } from '@xterm/xterm'

export const openFind = new Map<string, () => void>()

/** Convert a UTF-16 offset in a wrapped line to the cell used by xterm's selection API. */
function cellAt(buffer: IBuffer, cols: number, first: number, last: number, offset: number) {
  for (let row = first; row <= last; row++) {
    const line = buffer.getLine(row)!
    for (let col = 0; col < cols; col++) {
      const cell = line.getCell(col)
      if (!cell?.getWidth()) continue
      if (offset <= 0) return row * cols + col
      offset -= (cell.getChars() || ' ').length
    }
  }
  return (last + 1) * cols
}

export function findMatch(term: Terminal, query: string, direction: 1 | -1, restart = false): boolean {
  if (!query) return false
  const buffer = term.buffer.active
  const selection = restart ? undefined : term.getSelectionPosition()
  const pivot = direction === 1 ? selection?.end : selection?.start
  let row = Math.min(buffer.length - 1, pivot?.y ?? (direction === 1 ? 0 : buffer.length - 1))

  // Revisit the starting line once after wrapping to include matches on the other side of the selection.
  for (let visited = 0; visited <= buffer.length && row >= 0;) {
    let first = row,
      last = row
    while (first > 0 && buffer.getLine(first)?.isWrapped) first--
    while (buffer.getLine(last + 1)?.isWrapped) last++
    let text = '',
      boundary: number | undefined
    for (let y = first; y <= last; y++) {
      const line = buffer.getLine(y)!
      if (!visited && pivot?.y === y) boundary = text.length + line.translateToString(false, 0, pivot.x).length
      text += line.translateToString(y === last)
    }
    const end = boundary ?? text.length
    const index = direction === 1 ? text.indexOf(query, boundary) : text.slice(0, end).lastIndexOf(query)
    if (index >= 0) {
      const start = cellAt(buffer, term.cols, first, last, index)
      const length = cellAt(buffer, term.cols, first, last, index + query.length) - start
      const y = Math.floor(start / term.cols)
      if (y < buffer.viewportY || y >= buffer.viewportY + term.rows) term.scrollToLine(y)
      term.select(start % term.cols, y, length)
      return true
    }
    visited += last - first + 1
    row = direction === 1 ? (last + 1) % buffer.length : (first - 1 + buffer.length) % buffer.length
  }
  term.clearSelection()
  return false
}
