import { expect, it, vi } from 'vitest'
import { HiveError, type Project } from '@shared/contract'
import { Pulls, readPull } from './pulls'

const row = (number: number, extra: object = {}) => ({ number, title: 'T', url: `https://github.com/a/b/pull/${number}`, headRefName: 'feat/x', state: 'OPEN', isDraft: false, reviewDecision: '', statusCheckRollup: [], updatedAt: new Date(1000).toISOString(), ...extra })
const project = { id: 'p', path: '/p', isGitRepo: true } as Project

it('reads branch, state, review and checks', () => {
  expect(readPull('p', row(1))).toMatchObject({ branch: 'feat/x', state: 'open', review: null, checks: null })
  expect(readPull('p', row(1, { isDraft: true }))).toMatchObject({ state: 'draft' })
  // GitHub leaves the draft mark on one that was merged.
  expect(readPull('p', row(1, { isDraft: true, state: 'MERGED', reviewDecision: 'APPROVED' }))).toMatchObject({ state: 'merged', review: 'approved' })
  const checks = (...list: object[]) => readPull('p', row(1, { statusCheckRollup: list }))!.checks
  const ok = { status: 'COMPLETED', conclusion: 'SUCCESS' }
  expect(checks(ok, { status: 'COMPLETED', conclusion: 'SKIPPED' })).toBe('passing')
  expect(checks(ok, { status: 'IN_PROGRESS', conclusion: '' })).toBe('running')
  expect(checks({ status: 'IN_PROGRESS' }, { state: 'FAILURE' })).toBe('failing')
})

it('joins open and recent ones, keeps what it knew after an error, and does not ask twice in a row', async () => {
  let now = 2000
  const list = vi.fn(async (_folder: string, args: string[]) => (args.includes('open') ? [row(1)] : [row(1), row(2, { state: 'MERGED' }), row(0, { state: 'MERGED', updatedAt: '1960-01-01T00:00:00Z' })]))
  const pulls = new Pulls({ projects: () => [project, { ...project, id: 'q', isGitRepo: false }], list, emit: vi.fn(), now: () => now })
  expect((await pulls.api.refresh()).pulls.map((p) => p.number)).toEqual([2, 1])
  await pulls.api.list()
  expect(list).toHaveBeenCalledTimes(2)
  now += 60_000
  list.mockRejectedValue(new HiveError('signed-out', 'Signed out.'))
  expect(await pulls.api.refresh()).toMatchObject({ error: 'Signed out.', pulls: [{ number: 2 }, { number: 1 }] })
})
