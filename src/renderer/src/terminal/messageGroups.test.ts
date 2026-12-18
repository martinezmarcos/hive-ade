import { expect, it } from 'vitest'
import headless from '@xterm/headless'
import { claudeMessageFixture } from './claudeMessageFixture'
import { messageGroups, scanMessageGroups } from './messageGroups'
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
    await write('\x1b[7S')
    expect(term.buffer.active.viewportY).toBe(0)
    expect(scanMessageGroups(term, initial.lastColor).groups).toEqual([
      { start: 0, end: 1, background: 0x323232, clippedTop: true },
      { start: 4, end: 5, background: 0x323232 }
    ])
    expect(scanMessageGroups(term).groups).toEqual([{ start: 4, end: 5, background: 0x323232 }])
  } finally { term.dispose() }
})
