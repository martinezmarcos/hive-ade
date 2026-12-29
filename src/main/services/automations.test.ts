import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HiveError, nextRunAt, type AutomationInput, type AutomationTrigger, type CreateTerminal, type InboxItem, type Project } from '@shared/contract'
import { Automations, parseAutomations } from './automations'
import { JsonFile } from './json-file'

const at = (text: string) => new Date(text).getTime()
const schedule = (rest: Partial<Extract<AutomationTrigger, { kind: 'schedule' }>> = {}): AutomationTrigger =>
  ({ kind: 'schedule', every: 'day', hour: 9, minute: 30, day: 1, ...rest })

describe('schedules', () => {
  // 2026-01-02 is a Friday.
  it.each([
    ['later today', schedule(), '2026-01-02T08:00', '2026-01-02T09:30'],
    ['tomorrow when the time is now', schedule(), '2026-01-02T09:30', '2026-01-03T09:30'],
    ['over the weekend', schedule({ every: 'weekday' }), '2026-01-02T10:00', '2026-01-05T09:30'],
    ['on its weekday', schedule({ every: 'week', day: 4 }), '2026-01-02T10:00', '2026-01-08T09:30'],
    ['in the next hour', schedule({ every: 'hour', minute: 5 }), '2026-01-02T23:05', '2026-01-03T00:05']
  ])('run %s', (_name, trigger, after, expected) => {
    expect(nextRunAt(trigger, at(after))).toBe(at(expected))
  })
})

const item = (key: string, rest: Partial<InboxItem> = {}): InboxItem => ({
  id: key, provider: 'linear', kind: 'issue', key, title: 'Fix it', url: 'https://x', state: '', place: '', author: null, labels: [],
  draft: false, reason: 'assigned', updatedAt: 1, unread: true, ...rest
})

function setup() {
  let now = at('2026-01-02T08:00')
  const started: CreateTerminal[] = []
  const branches: string[] = []
  const world = { state: 'idle' as 'idle' | 'working', taken: new Set<string>() }
  const worktree = (id: string, isPrimary: boolean) => ({ id, projectId: 'p', name: id, path: `/${id}`, branch: id, isPrimary, changes: null })
  const project: Project = { id: 'p', name: 'Shop', path: '/shop', isGitRepo: true, color: null, collapsed: false, worktrees: [worktree('main', true)] }
  const store = new JsonFile(join(mkdtempSync(join(tmpdir(), 'hive-auto-')), 'automations.json'), parseAutomations)
  const automations = new Automations({
    store, emit: () => {}, now: () => now,
    project: (id) => (id === 'p' ? project : null),
    createWorktree: async ({ branch }) => {
      if (world.taken.has(branch)) throw new HiveError('conflict', 'taken')
      world.taken.add(branch)
      branches.push(branch)
      return worktree(branch, false)
    },
    terminals: {
      create: async (input) => {
        started.push(input)
        return { id: `t${started.length}`, worktreeId: input.worktreeId, title: '', cwd: '', cols: 1, rows: 1, exitCode: null, shellAgent: null, shellAccountId: null, agent: null }
      },
      list: async () => started.map((_, i) => ({
        id: `t${i + 1}`, worktreeId: 'main', title: '', cwd: '', cols: 1, rows: 1, exitCode: null, shellAgent: null, shellAccountId: null, agent: { id: 'claude' as const, state: world.state, accountId: null, since: 0 }
      })),
      rename: async () => {}
    },
    detail: async () => ({ body: 'It breaks', comments: [], moreComments: false })
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
  const tickAt = async (time: string) => {
    now = at(time)
    automations.tick()
    await settle()
  }
  return { automations, store, started, branches, world, tickAt }
}
const input = (rest: Partial<AutomationInput> = {}): AutomationInput => ({
  name: 'Triage', prompt: 'Look at the bugs', agentId: 'claude', harnessId: null, projectId: 'p', place: 'checkout', enabled: true, trigger: schedule(), ...rest
})

describe('automations', () => {
  it('run once when their time comes', async () => {
    const { automations, started, tickAt } = setup()
    await automations.api.save(null, input())
    await tickAt('2026-01-02T09:29')
    expect(started).toHaveLength(0)
    await tickAt('2026-01-02T09:30')
    await tickAt('2026-01-02T09:31')
    expect(started).toMatchObject([{ worktreeId: 'main', agentId: 'claude', prompt: 'Look at the bugs' }])
  })

  it('run late after a short absence, and say so after a long one', async () => {
    const { automations, started, tickAt, store } = setup()
    await automations.api.save(null, input())
    await tickAt('2026-01-02T10:15')
    expect(started).toHaveLength(1)
    // Closed for four days: one line, not four agents.
    await tickAt('2026-01-06T20:00')
    expect(started).toHaveLength(1)
    expect(store.value.runs.map((r) => r.status)).toEqual(['skipped', 'started'])
    expect(store.value.automations[0]!.nextRunAt).toBe(at('2026-01-07T09:30'))
  })

  it('do not pile up while the previous run is working', async () => {
    const { automations, started, tickAt, world } = setup()
    await automations.api.save(null, input({ trigger: schedule({ every: 'hour', minute: 0 }) }))
    await tickAt('2026-01-02T09:00')
    world.state = 'working'
    await tickAt('2026-01-02T10:00')
    expect(started).toHaveLength(1)
  })

  it('give the work to a bot, as a task of its own', async () => {
    const { automations, started, store } = setup()
    const { id } = await automations.api.save(null, input({ harnessId: 'h-1' }))
    await automations.api.run(id)
    expect(started).toMatchObject([{ agentId: 'claude', harnessId: 'h-1', task: true }])
    await expect(automations.api.save(null, input({ agentId: 'antigravity', harnessId: 'h-1' }))).rejects.toMatchObject({ code: 'invalid' })
    const { harnessId: _, ...old } = store.value.automations[0]!
    expect(parseAutomations({ automations: [old], runs: [] }).automations).toMatchObject([{ id, harnessId: null }])
  })

  it('stay quiet when paused, but can be started by hand', async () => {
    const { automations, started, tickAt } = setup()
    const { id } = await automations.api.save(null, input({ enabled: false }))
    await tickAt('2026-01-02T09:30')
    await automations.onInbox([item('ENG-1')])
    expect(started).toHaveLength(0)
    await automations.api.run(id)
    expect(started).toHaveLength(1)
  })

  it('work on matching inbox items, each in its own worktree', async () => {
    const { automations, started, branches } = setup()
    await automations.api.save(null, input({ place: 'new-worktree', trigger: { kind: 'inbox', provider: 'linear', item: 'issue' } }))
    await automations.onInbox([item('ENG-1'), item('#2', { provider: 'github' }), item('ENG-2', { reason: 'author' }), item('ENG-3')])
    expect(branches).toEqual(['auto/triage-eng-1-0102-0800', 'auto/triage-eng-3-0102-0800'])
    expect(started[0]!.prompt).toMatch(/^Look at the bugs[\s\S]*ENG-1[\s\S]*<description>\nIt breaks/)
  })

  it('do not start an agent for every item of a flood', async () => {
    const { automations, started, store } = setup()
    await automations.api.save(null, input({ trigger: { kind: 'inbox', provider: null, item: null } }))
    await automations.onInbox(Array.from({ length: 20 }, (_, i) => item(`ENG-${i}`)))
    expect(started).toHaveLength(3)
    expect(store.value.runs[0]).toMatchObject({ status: 'skipped', note: expect.stringContaining('17 more') })
  })

  it('finds a free branch name, and records a run that cannot start', async () => {
    const { automations, branches, store } = setup()
    const { id } = await automations.api.save(null, input({ place: 'new-worktree' }))
    await automations.api.run(id)
    await automations.api.run(id)
    expect(branches).toEqual(['auto/triage-0102-0800', 'auto/triage-0102-0800-2'])
    store.set({ ...store.value, automations: store.value.automations.map((a) => ({ ...a, projectId: 'gone' })) })
    await expect(automations.api.run(id)).rejects.toMatchObject({ message: expect.stringContaining('project') })
    expect(store.value.runs[0]!.status).toBe('failed')
  })

  it('refuses what could never run', async () => {
    const { automations } = setup()
    await expect(automations.api.save(null, input({ prompt: '  ' }))).rejects.toMatchObject({ code: 'invalid' })
    await expect(automations.api.save(null, input({ trigger: schedule({ hour: 25 }) }))).rejects.toMatchObject({ code: 'invalid' })
  })
})
