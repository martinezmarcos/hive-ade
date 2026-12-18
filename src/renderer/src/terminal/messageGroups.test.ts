import { expect, it } from 'vitest'
import headless from '@xterm/headless'
import { claudeMessageFixture } from './claudeMessageFixture'
import { blankMessageNeighbour, messageBoxBounds, messageBoxHorizontalBounds, messageGroups, scanMessageGroups } from './messageGroups'
const box = (text: string) => ({ text, background: 0x323232 })
const plain = (text: string) => ({ text, background: null })
it('joins wrapped messages and splits adjacent prompts of the same color', () => {
  const rows = [box('❯ Hello'), box('  there'), box('  friend'), box('› Another'), box('  line'), plain('done')]
  expect(messageGroups(rows, 0, 6)).toEqual([
    { start: 0, end: 3, background: 0x323232 },
    { start: 3, end: 5, background: 0x323232 }
  ])
  expect(messageGroups(rows, 1, 2)).toEqual([{ start: 0, end: 3, background: 0x323232 }])
})
it('keeps diff blocks and ordinary prompt characters without explicit backgrounds', () => {
  expect(messageGroups([box('-old'), box('+new'), plain('> shell'), box('status')], 0, 4)).toEqual([])
})

it('reads the two captured Claude messages from the alternate screen and retains the clipped first group after scrolling', async () => {
  const term = new headless.Terminal({ cols: 141, rows: 40, allowProposedApi: true })
  const write = (data: string) => new Promise<void>(resolve => term.write(data, resolve))
  try {
    await write(claudeMessageFixture)
    expect(term.buffer.active.type).toBe('alternate')
    expect(term.buffer.active.getLine(6)?.getCell(0)?.getChars()).toBe('❯')
    expect(term.buffer.active.getLine(6)?.getCell(140)?.getBgColor()).toBe(0x323232)
    const initial = scanMessageGroups(term)
    expect(initial.groups).toEqual([
      { start: 6, end: 8, background: 0x323232 },
      { start: 11, end: 12, background: 0x323232 }
    ])
    expect(initial.lastColor).toBe(0x323232)
    expect(blankMessageNeighbour(term, 5)).toBe(true)
    expect(blankMessageNeighbour(term, 8)).toBe(true)
    expect(blankMessageNeighbour(term, 9)).toBe(false)
    expect(blankMessageNeighbour(term, 10)).toBe(true)
    expect(blankMessageNeighbour(term, 12)).toBe(true)
    await write('\x1b[7S')
    expect(term.buffer.active.viewportY).toBe(0)
    expect(blankMessageNeighbour(term, -1)).toBe(false)
    expect(scanMessageGroups(term, initial.lastColor).groups).toEqual([
      { start: 0, end: 1, background: 0x323232, clippedTop: true },
      { start: 4, end: 5, background: 0x323232 }
    ])
    expect(scanMessageGroups(term).groups).toEqual([{ start: 4, end: 5, background: 0x323232 }])
  } finally { term.dispose() }
})

it('adds three pixels of air only beside blank rows and keeps clipped edges flush', () => {
  expect(messageBoxBounds(6, 8, 20, false, false, true, true)).toEqual({ top: 117, height: 46 })
  expect(messageBoxBounds(6, 8, 20, false, false, false, true)).toEqual({ top: 121, height: 42 })
  expect(messageBoxBounds(6, 8, 20, false, false, true, false)).toEqual({ top: 117, height: 42 })
  expect(messageBoxBounds(6, 8, 20, false, false, false, false)).toEqual({ top: 121, height: 38 })
  expect(messageBoxBounds(0, 2, 20, true, false, true, true)).toEqual({ top: 0, height: 43 })
  expect(messageBoxBounds(38, 40, 20, false, true, true, true)).toEqual({ top: 757, height: 43 })
})

it('extends message boxes seven pixels into the terminal margin with equal pane gaps', () => {
  // The fitted grid can leave a different remainder on every resize.
  for (const screenWidth of [760, 769, 775.5, 780]) {
    expect(messageBoxHorizontalBounds(800, 10, screenWidth)).toEqual({
      left: 3, right: 3, radius: 7, leftBorder: true, rightBorder: true
    })
  }
  expect(messageBoxHorizontalBounds(800, 32, 730)).toEqual({
    left: 25, right: 25, radius: 7, leftBorder: true, rightBorder: true
  })
})

it('uses only available margin and keeps borders clear of the first and last cells', () => {
  expect(messageBoxHorizontalBounds(800, 3, 790)).toEqual({
    left: 0, right: 0, radius: 3, leftBorder: true, rightBorder: true
  })
  expect(messageBoxHorizontalBounds(800, 0, 793)).toEqual({
    left: 0, right: 0, radius: 0, leftBorder: false, rightBorder: true
  })
  expect(messageBoxHorizontalBounds(800, 0, 800)).toEqual({
    left: 0, right: 0, radius: 0, leftBorder: false, rightBorder: false
  })
  expect(messageBoxHorizontalBounds(800, 10, 789.5)).toEqual({
    left: .5, right: .5, radius: 0, leftBorder: true, rightBorder: false
  })
})
