import { describe, expect, it } from 'vitest'
import type { AgentState, Card, Harness, HarnessChecks, TerminalInfo } from '@shared/contract'
import { cardStatus, chooseWorker, dropBefore, inProject, sharedLabel, sharedWith, shownCards, stepBefore, withMoves, workerOf } from './boardRules'

const card = (id: string, rest: Partial<Card> = {}): Card => ({
  id, column: 'todo', title: id, notes: '', projectId: 'p', agentId: 'claude', harnessId: null, place: 'new-worktree', item: null,
  createdAt: 0, movedAt: 0, startedAt: null, worktreeId: null, terminalId: null, branch: null, mergedPull: null, ...rest
})
const terminal = (state: AgentState, checks?: HarnessChecks, exitCode: number | null = null) => ({ id: 't', exitCode, checks, agent: { id: 'claude', state, accountId: null, since: 0 } }) as TerminalInfo

describe('cards', () => {
  it('keep a move on its way over older news', () => {
    const moves = [{ id: 'a', column: 'done' as const, beforeId: null }, { id: 'b', column: 'todo' as const, beforeId: 'c' }]
    expect(withMoves([card('a'), card('c'), card('b')], moves).map(c => c.id + c.column)).toEqual(['btodo', 'ctodo', 'adone'])
  })
  it('are found by every word, wherever it is', () => {
    const all = [card('a', { title: 'Fix the total', notes: 'Rounding' }), card('b', { title: 'Fix it', projectId: 'q', item: { id: '', provider: 'linear', key: 'ENG-42', title: '', url: '' } })]
    expect(shownCards(all, null, ' round FIX ').map(c => c.id)).toEqual(['a'])
    expect(shownCards(all, null, 'eng-42').map(c => c.id)).toEqual(['b'])
    expect(shownCards(all, 'q', '').map(c => c.id)).toEqual(['b'])
  })
  it('step up and down, and stop at the ends', () => {
    const column = [card('a'), card('b'), card('c')]
    expect([stepBefore(column, 'a', -1), stepBefore(column, 'a', 1), stepBefore(column, 'b', 1), stepBefore(column, 'c', -1), stepBefore(column, 'c', 1)]).toEqual([undefined, 'c', null, 'b', undefined])
  })
  it('say which files other work changed too, until one of the two is over', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(id => card(id, { title: 'Card ' + id, column: 'doing', worktreeId: id })) as [Card, Card, Card]
    const overlaps = [{ cardIds: ['a', 'b'] as [string, string], files: ['src/cart.ts'] }, { cardIds: ['c', 'a'] as [string, string], files: ['src/cart.ts', 'src/tax.ts'] }]
    expect(sharedLabel(sharedWith(b, overlaps, [a, b, c]))).toBe('cart.ts also changed in Card a')
    expect(sharedLabel(sharedWith(c, overlaps, [a, b, c]))).toBe('2 files also changed in Card a')
    expect(sharedLabel(sharedWith(a, overlaps, [a, b, c]))).toBe('2 files also changed in 2 cards')
    expect(sharedWith(a, overlaps, [a, { ...b, column: 'done' }])).toEqual([])
    expect(sharedWith({ ...a, column: 'done' }, overlaps, [a, b, c])).toEqual([])
  })
  it('land before the first card whose middle is below the pointer', () => {
    const others = [{ id: 'a', middle: 40 }, { id: 'b', middle: 120 }]
    expect([dropBefore(others, 0), dropBefore(others, 41), dropBefore(others, 500), dropBefore([], 10)]).toEqual(['a', 'b', null, null])
  })
})

it.each([
  ['never started', {}, undefined, undefined],
  ['closed', { startedAt: 1 }, undefined, 'Agent closed'],
  ['closed and done', { startedAt: 1, column: 'done' }, undefined, undefined],
  ['ended', { startedAt: 1 }, terminal('done', undefined, 0), 'Agent closed'],
  ['asking', { startedAt: 1 }, terminal('needs-input'), 'Needs you'],
  ['checking', { startedAt: 1 }, terminal('working', 'running'), 'Running checks'],
  ['at work after failed checks', { startedAt: 1 }, terminal('working', 'failed'), 'Working'],
  ['finished with failed checks', { startedAt: 1 }, terminal('done', 'failed'), 'Checks failed'],
  ['finished', { startedAt: 1 }, terminal('done', 'passed'), 'Finished'],
  ['interrupted', { startedAt: 1 }, terminal('idle'), 'Idle']
] as const)('says how an agent goes: %s', (_name, rest, open, label) => {
  expect(cardStatus(card('a', rest), open, false)?.label).toBe(label)
})

it('chooses an agent or a harness, and leaves behind the harness of another project', () => {
  for (const value of ['agent:codex', 'harness:h-1']) expect(workerOf(chooseWorker(value, []))).toBe(value)
  expect(chooseWorker('harness:h-1', [{ id: 'h-1', agentId: 'codex' }])).toEqual({ agentId: 'codex', harnessId: 'h-1' })
  const harnesses = [{ id: 'own', projectId: 'p' }, { id: 'any', projectId: null }] as Harness[]
  const to = { id: 'q', isGitRepo: false }
  expect(inProject(card('a', { harnessId: 'own' }), to, harnesses)).toMatchObject({ projectId: 'q', harnessId: null, place: 'checkout' })
  expect(inProject(card('a', { harnessId: 'any' }), { id: 'q', isGitRepo: true }, harnesses)).toMatchObject({ harnessId: 'any', place: 'new-worktree' })
})
