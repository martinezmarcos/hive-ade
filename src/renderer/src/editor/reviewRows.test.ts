import { describe, expect, it } from 'vitest'
import { rowsFor } from './reviewRows'

const diff = { path: 'a.ts', binary: false, before: 'one\nold\nlast', after: 'one\nnew\nlast' }
describe('review rows', () => {
  it('keeps source line numbers for both sides of an inline change', () => {
    expect(rowsFor(diff, false, false, [])[0]).toMatchObject([
      { text: 'one', side: 'after', line: 1 },
      { text: 'old', side: 'before', line: 2 },
      { text: 'new', side: 'after', line: 2 },
      { text: 'last', side: 'after', line: 3 }
    ])
  })
  it('aligns an insertion with an empty row in the old side', () => {
    const [left, right] = rowsFor({ ...diff, after: 'one\nold\nextra\nlast' }, true, false, [])
    expect(left?.map(r => r.text)).toEqual(['one', 'old', '', 'last'])
    expect(right?.map(r => r.text)).toEqual(['one', 'old', 'extra', 'last'])
  })
  it('keeps lines with comments visible when unchanged lines are folded', () => {
    const text = Array.from({ length: 20 }, (_, i) => 'line ' + (i + 1)).join('\n')
    const same = { ...diff, before: text, after: text }
    expect(rowsFor(same, false, true, [])[0]?.length).toBe(7)
    expect(rowsFor(same, false, true, [{
      id: '1', path: diff.path, side: 'after', startLine: 10, endLine: 10, quote: 'line 10', text: 'comment'
    }])[0]?.length).toBe(20)
  })
})
