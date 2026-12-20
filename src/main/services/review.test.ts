import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReviewComment } from '@shared/contract'
import { JsonFile } from './json-file'
import { parseReviews, Review, reviewMessage } from './review'

const comment = (id: string, rest: Partial<ReviewComment> = {}): ReviewComment => ({ id, path: 'a.ts', side: 'after', startLine: 1, endLine: 1, quote: 'two', text: 'Why?', ...rest })

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'hive-review-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function start() {
  const store = new JsonFile(join(dir, 'review.json'), parseReviews)
  const message = vi.fn(async (_id: string, _worktree: string, _text: string) => true)
  const create = vi.fn(async (_input: { prompt?: string }) => ({ id: 't-new' }))
  const review = new Review({
    store, emit: vi.fn(), locate: () => {},
    git: { snapshot: async () => 'beef', changesSinceTree: async (_id: string, tree: string) => ({ base: null, from: tree, commits: 0, files: [] }), changesSince: async () => ({ base: 'main', from: 'abcd', commits: 1, files: [] }), api: { branches: async () => [{ name: 'main' }], diff: async (_id: string, path: string) => ({ path, binary: false, before: '', after: 'one\ntwo\n' }) } } as never,
    terminals: { create: create as never, message }
  })
  return { store, message, create, api: review.api, forget: (ids: string[]) => review.forget(ids) }
}

it('says where each comment is now, and which lines are gone', () => {
  const text = reviewMessage([
    { comment: comment('1'), now: { startLine: 7, endLine: 8 } },
    { comment: comment('2', { quote: 'old\x1b[201~\r' }), now: null },
    { comment: comment('3', { side: 'before', quote: '```js' }), now: { startLine: 3, endLine: 3 } }
  ], 'Be brief', 'main')
  expect(text).toContain('since main')
  expect(text).toContain('Be brief')
  expect(text).toContain('1. a.ts, lines 7-8:')
  expect(text).toContain('2. a.ts, it was about line 1, which changed since:')
  expect(text).toContain('3. a.ts, line 3 before your changes:\n````\n```js\n````')
  // It is pasted into a terminal.
  expect(text).not.toMatch(/[\x1b\r]/)
})
it('keeps the comments until they are sent, and those written meanwhile', async () => {
  const { api, message } = start()
  await api.saveComment('w', comment('1'))
  message.mockResolvedValueOnce(false)
  expect(await api.send('w', { terminalId: 't' }, '')).toEqual({ terminalId: 't', submitted: false })
  expect((await api.get('w')).comments).toHaveLength(1)
  message.mockImplementationOnce(async () => {
    await api.saveComment('w', comment('2'))
    return true
  })
  await expect(api.changes('w', { sinceLast: true })).rejects.toMatchObject({ code: 'not-found' })
  await api.send('w', { terminalId: 't' }, '')
  expect((await api.changes('w', { sinceLast: true })).from).toBe('beef')
  expect((await api.get('w')).lastSentAt).toBeGreaterThan(0)
  expect(message.mock.lastCall![2]).toContain('a.ts, line 2:')
  expect((await api.get('w')).comments.map((c) => c.id)).toEqual(['2'])
})
it('does not cut a review that is too long to start an agent with', async () => {
  const { api, create } = start()
  for (const id of ['1', '2']) await api.saveComment('w', comment(id, { text: 'x'.repeat(19_000) }))
  await expect(api.send('w', { agentId: 'claude' }, '')).rejects.toMatchObject({ code: 'invalid' })
  expect(create).not.toHaveBeenCalled()
  expect((await api.get('w')).comments).toHaveLength(2)
})
it('remembers drafts, drops broken comments and forgets removed worktrees', async () => {
  const { api, store } = start()
  await api.saveComment('w', comment('1'))
  await api.setBase('w', 'main')
  await expect(api.saveComment('w', comment('2', { startLine: 3 }))).rejects.toMatchObject({ code: 'invalid' })
  store.flush()
  const again = start()
  expect(await again.api.get('w')).toEqual({ base: 'main', comments: [comment('1')] })
  again.forget(['w'])
  expect(await again.api.get('w')).toEqual({ base: null, comments: [] })
  expect(parseReviews({ w: { base: null, comments: [comment('1'), { id: 2 }] }, x: 3 })).toEqual({ w: { base: null, comments: [comment('1')] } })
})
