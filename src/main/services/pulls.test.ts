import { expect, it, vi } from 'vitest'
import { HiveError, type Project } from '@shared/contract'
import { Pulls, readChecks, readPull, suggestPull } from './pulls'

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
  const list = vi.fn(async (_folder: string, args: string[]) => JSON.stringify(args.includes('open') ? [row(1)] : [row(1), row(2, { state: 'MERGED' }), row(0, { state: 'MERGED', updatedAt: '1960-01-01T00:00:00Z' })]))
  const pulls = new Pulls({ projects: () => [project, { ...project, id: 'q', isGitRepo: false }], gh: list, git: {} as never, baseOf: async () => null, emit: vi.fn(), now: () => now })
  expect((await pulls.api.refresh()).pulls.map((p) => p.number)).toEqual([2, 1])
  await pulls.api.list()
  expect(list).toHaveBeenCalledTimes(2)
  now += 60_000
  list.mockRejectedValue(new HiveError('signed-out', 'Signed out.'))
  expect(await pulls.api.refresh()).toMatchObject({ error: 'Signed out.', pulls: [{ number: 2 }, { number: 1 }] })
})

it('names each check, and fills the form from the commits', () => {
  expect(readChecks([
    { workflowName: 'CI', name: 'check', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://x/1' },
    { workflowName: 'CI', name: 'app', status: 'QUEUED', detailsUrl: 'javascript:1' }, { context: 'deploy', state: 'FAILURE' }, { name: 'old', status: 'COMPLETED', conclusion: 'SKIPPED' }
  ])).toEqual([
    { name: 'CI / check', state: 'passing', url: 'https://x/1' }, { name: 'CI / app', state: 'running', url: null },
    { name: 'deploy', state: 'failing', url: null }, { name: 'old', state: 'skipped', url: null }
  ])
  expect(suggestPull('feat/x', [{ subject: 'Fix it', body: 'Because.\n\nCo-Authored-By: A <a@b>' }])).toEqual({ title: 'Fix it', body: 'Because.' })
  expect(suggestPull('feat/new-cart', [{ subject: 'Two', body: '' }, { subject: 'One', body: '' }])).toEqual({ title: 'New cart', body: '- One\n- Two' })
})

it('publishes before it opens one, and merges only what the user saw, with the address they commit with', async () => {
  const steps: string[][] = []
  const gh = vi.fn(async (_folder: string, args: string[], _input?: string) => {
    steps.push(args)
    return args[1] === 'create' ? 'https://github.com/a/b/pull/7\n' : args[1] === 'list' ? '[]' : JSON.stringify(row(7))
  })
  const here = { ...project, worktrees: [{ id: 'w', isPrimary: true }] } as Project
  const git = { publish: async () => (steps.push(['push']), 'feat/x'), email: async () => 'me@users.noreply.github.com', api: { status: async () => ({ branch: 'feat/x' }) } }
  const { api } = new Pulls({ projects: () => [here], gh, git: git as never, baseOf: async () => null, emit: vi.fn() })
  expect(await api.create('w', { title: '--web', body: 'Text', base: 'main', draft: true })).toMatchObject({ number: 7 })
  expect(steps.slice(0, 2)).toEqual([['push'], ['pr', 'create', '--title=--web', '--body-file=-', '--head=feat/x', '--base=main', '--draft']])
  expect(gh.mock.calls[0]![2]).toBe('Text')
  await expect(api.create('w', { title: 'x', body: '', base: 'feat/x', draft: false })).rejects.toMatchObject({ code: 'invalid' })

  const head = 'a'.repeat(40)
  await api.merge('p', 7, { method: 'squash', head })
  expect(steps).toContainEqual(['pr', 'merge', '7', '--squash', `--match-head-commit=${head}`, '--author-email=me@users.noreply.github.com'])
  await expect(api.merge('p', 7, { method: 'admin' as never, head })).rejects.toMatchObject({ code: 'invalid' })
})
