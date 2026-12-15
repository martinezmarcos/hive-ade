import type { Terminal } from '@xterm/xterm'
import { ask } from '../components/Dialogs'
import { report } from '../state/data'

/** Convert string offsets to terminal cells, including wide glyphs and wrapped lines. */
export async function findText(term: Terminal) {
  const values = await ask({
    title: 'Find in terminal',
    submit: 'Find next',
    fields: [{ name: 'query', label: 'Find text', value: term.getSelection().split('\n')[0] ?? '' }]
  })
  if (!values?.query || !term.element?.isConnected) return
  const needle = values.query
  const buffer = term.buffer.active
  const selection = term.getSelectionPosition()
  const start = selection ? selection.end.y * term.cols + selection.end.x : 0
  let first: [number, number] | undefined
  let next: [number, number] | undefined
  let line = ''
  let cells: number[] = []
  function scan(endCell: number) {
    let index = line.indexOf(needle)
    while (index >= 0) {
      const offset = cells[index]!
      const match: [number, number] = [offset, (cells[index + needle.length] ?? endCell) - offset]
      first ??= match
      if (offset >= start) {
        next = match
        break
      }
      index = line.indexOf(needle, index + needle.length)
    }
    line = ''
    cells = []
  }
  for (let row = 0; row < buffer.length && !next; row++) {
    const entry = buffer.getLine(row)
    if (!entry) continue
    const wraps = buffer.getLine(row + 1)?.isWrapped
    let endCell = row * term.cols
    for (let col = 0; col < entry.length; col++) {
      const cell = entry.getCell(col)
      if (!cell || !cell.getWidth()) continue
      let chars = cell.getChars()
      if (!chars && !wraps && !entry.translateToString(true, col).length) break
      chars ||= ' '
      line += chars
      for (let i = 0; i < chars.length; i++) cells.push(row * term.cols + col)
      endCell = row * term.cols + col + cell.getWidth()
    }
    if (!wraps) scan(endCell)
  }
  const match = next ?? first
  if (!match) {
    report('No matching text in this terminal.')
    return
  }
  const row = Math.floor(match[0] / term.cols)
  term.scrollToLine(row)
  term.select(match[0] % term.cols, row, match[1])
  term.focus()
}
