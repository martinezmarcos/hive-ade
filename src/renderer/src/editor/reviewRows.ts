import { Chunk } from '@codemirror/merge'
import { Text } from '@codemirror/state'
import type { FileDiff, ReviewComment } from '@shared/contract'
import { locateComment } from '../state/review'

type Side = ReviewComment['side']
export type Row = { text: string; side?: Side; line?: number; before?: number; change?: Side }

export function rowsFor(diff: FileDiff, split: boolean, collapse: boolean, comments: ReviewComment[]): Row[][] {
  const before = Text.of(diff.before.split(/\r?\n/)), after = Text.of(diff.after.split(/\r?\n/))
  const left: Row[] = [], right: Row[] = []
  let a = 1, b = 1
  const protectedLines = comments.flatMap(c => {
    const location = locateComment(c, diff[c.side])
    return location ? [{ side: c.side, ...location }] : []
  })
  function unchanged(count: number) {
    const folding = collapse && count > 9 && !protectedLines.some(c => {
      const start = c.side === 'before' ? a : b
      return c.startLine < start + count && c.endLine >= start
    })
    for (let i = 0; i < count; i++) {
      if (folding && i === 3) {
        const row = { text: '⋯ ' + (count - 6) + ' unchanged lines' }
        right.push(row); if (split) left.push(row)
      }
      if (folding && i >= 3 && i < count - 3) { a++; b++; continue }
      if (split) left.push({ text: before.line(a).text, side: 'before', line: a })
      right.push({ text: after.line(b).text, side: 'after', line: b, before: split ? undefined : a })
      a++; b++
    }
  }
  for (const chunk of Chunk.build(before, after)) {
    const startA = before.lineAt(chunk.fromA).number, startB = after.lineAt(chunk.fromB).number
    unchanged(Math.min(startA - a, startB - b))
    const endA = chunk.toA > chunk.fromA ? before.lineAt(Math.min(before.length, chunk.endA)).number : a - 1
    const endB = chunk.toB > chunk.fromB ? after.lineAt(Math.min(after.length, chunk.endB)).number : b - 1
    const removed: Row[] = [], added: Row[] = []
    while (a <= endA) { removed.push({ text: before.line(a).text, side: 'before', line: a, change: 'before' }); a++ }
    while (b <= endB) { added.push({ text: after.line(b).text, side: 'after', line: b, change: 'after' }); b++ }
    if (split) {
      const count = Math.max(removed.length, added.length)
      for (let i = 0; i < count; i++) { left.push(removed[i] ?? { text: '' }); right.push(added[i] ?? { text: '' }) }
    } else right.push(...removed, ...added)
  }
  unchanged(Math.min(before.lines - a + 1, after.lines - b + 1))
  return split ? [left, right] : [right]
}


/** Both split editors reserve the same block after the corresponding source row. */
export function commentRow(rows: Row[][], diff: FileDiff, comment: ReviewComment) {
  const position = locateComment(comment, diff[comment.side])
  if (!position) return null
  const side = rows.length === 2 && comment.side === 'after' ? 1 : 0
  const row = rows[side]!.findIndex(r => (r.side === comment.side && r.line === position.endLine) ||
    (comment.side === 'before' && r.before === position.endLine))
  return row < 0 ? null : { side, row }
}
