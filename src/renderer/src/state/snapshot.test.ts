import { expect, it, vi } from 'vitest'
import { watchSnapshot, type LoadFailure } from './snapshot'

function setup() {
  const reads: PromiseWithResolvers<string>[] = []
  let emit!: (value: string) => void
  const receive = vi.fn()
  const fail = vi.fn<(failure: LoadFailure) => void>()
  const stop = watchSnapshot<string>(
    (listener) => ((emit = listener), () => {}),
    () => (reads.push(Promise.withResolvers<string>()), reads.at(-1)!.promise),
    receive,
    fail
  )
  const settle = () => new Promise((done) => setTimeout(done))
  return { reads, emit: (value: string) => emit(value), receive, fail, stop, settle }
}

it('ignores a first read that arrives after a newer event', async () => {
  const s = setup()
  s.emit('new')
  s.reads[0]!.resolve('old')
  await s.settle()
  expect(s.receive.mock.calls).toEqual([['new']])
})

it('reports a failed read and reads again on retry', async () => {
  const s = setup()
  s.reads[0]!.reject(new Error('offline'))
  await s.settle()
  expect(s.fail.mock.calls[0]![0].message).toBe('offline')
  s.fail.mock.calls[0]![0].retry()
  s.reads[1]!.resolve('value')
  await s.settle()
  expect(s.receive.mock.calls).toEqual([['value']])
})

it('says nothing after it stops', async () => {
  const s = setup()
  s.stop()
  s.reads[0]!.reject(new Error('late'))
  await s.settle()
  expect(s.fail).not.toHaveBeenCalled()
})
