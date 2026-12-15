import { expect, it } from 'vitest'
import { orderedOutput } from './stream'
it('joins an overlapping snapshot and live stream once and in order', () => {
  const seqs: number[] = []
  const stream = orderedOutput((c) => seqs.push(c.seq))
  for (const seq of [2, 4, 4]) stream.event({ seq, data: '' })
  stream.snapshot({ seq: 2, data: '' })
  for (const seq of [5, 3, 3]) stream.event({ seq, data: '' })
  expect(seqs).toEqual([2, 3, 4, 5])
})
