import { describe, expect, it } from 'vitest'
import { cardLead, cardOverlaps, cardPull, columnAfter, moveCard, type BoardColumn, type PullRequest } from '.'

const cards = (text: string) => text.split(' ').map((one) => ({ id: one[0]!, column: ({ t: 'todo', d: 'doing' } as Record<string, BoardColumn>)[one[1]!]! }))
const show = (list: { id: string; column: BoardColumn }[]) => list.map((c) => c.id + c.column[0]).join(' ')

describe('moving a card', () => {
  it.each([
    ['down in its column', 'a', 'todo', 'c', 'bt at ct xd'],
    ['up in its column', 'c', 'todo', 'a', 'ct at bt xd'],
    ['to the end of its column', 'a', 'todo', null, 'bt ct xd at'],
    ['to another column', 'b', 'doing', 'x', 'at ct bd xd'],
    ['to the end of another column', 'b', 'doing', null, 'at ct xd bd'],
    ['before one that left the column meanwhile', 'a', 'doing', 'b', 'bt ct xd ad'],
    ['before itself', 'b', 'todo', 'b', 'at bt ct xd'],
    ['that is gone', 'z', 'todo', null, 'at bt ct xd']
  ] as const)('%s', (_name, id, column, before, expected) => {
    expect(show(moveCard(cards('at bt ct xd'), id, column, before))).toBe(expected)
  })
})

it('follows the agent, but not out of done', () => {
  expect(columnAfter('todo', 'working')).toBe('doing')
  expect(columnAfter('review', 'working')).toBe('doing')
  expect(columnAfter('doing', 'done')).toBe('review')
  expect(columnAfter('done', 'working')).toBeNull()
  // The user took it back before the agent began.
  expect(columnAfter('todo', 'done')).toBeNull()
  for (const state of ['starting', 'needs-input', 'idle', 'exited'] as const) expect(columnAfter('doing', state)).toBeNull()
})

it('knows its pull request from an older one of a branch with the same name', () => {
  const pull = (number: number, updatedAt: number, rest: Partial<PullRequest> = {}): PullRequest =>
    ({ projectId: 'p', number, title: '', url: '', branch: 'fix', state: 'open', review: null, checks: null, updatedAt, ...rest })
  const card = { projectId: 'p', startedAt: 100 }
  expect(cardPull(card, 'fix', [pull(1, 50, { state: 'merged' })])).toBeUndefined()
  expect(cardPull(card, 'fix', [pull(1, 50), pull(2, 150), pull(3, 160, { projectId: 'other' }), pull(4, 170, { branch: 'x' })])?.number).toBe(2)
  expect(cardPull(card, null, [pull(2, 150)])).toBeUndefined()
})

it('says each thing once in the first message', () => {
  const item = { id: 'i', provider: 'linear' as const, key: 'ENG-1', title: 'Fix it', url: '' }
  expect(cardLead({ title: 'Fix it', notes: ' With a test. ', item: null }, false)).toBe('Fix it\n\nWith a test.')
  expect(cardLead({ title: 'Fix it', notes: '', item }, false)).toBe('Work on this task.')
  expect(cardLead({ title: 'Only the header', notes: '', item }, false)).toBe('Work on this task.\n\nOnly the header')
  expect(cardLead({ title: 'Fix it', notes: '', item: null }, true)).toContain('go on from there')
})

it('pairs the cards at work whose worktrees changed the same files', () => {
  const card = (id: string, column: BoardColumn, worktreeId: string | null, projectId = 'p') => ({ id, column, worktreeId, projectId })
  const touched = new Map([['w1', new Set(['b', 'a', 'x'])], ['w2', new Set(['a', 'b'])], ['w3', new Set(['a'])], ['w4', new Set(['z'])]])
  expect(cardOverlaps([
    card('one', 'doing', 'w1'), card('same place', 'review', 'w1'), card('two', 'review', 'w2'), card('merged', 'done', 'w3'),
    card('waiting', 'todo', 'w3'), card('apart', 'doing', 'w4'), card('elsewhere', 'doing', 'w3', 'other'), card('gone', 'doing', 'w9'), card('nowhere', 'doing', null)
  ], touched)).toEqual([{ cardIds: ['one', 'two'], files: ['a', 'b'] }, { cardIds: ['same place', 'two'], files: ['a', 'b'] }])
})
