import { expect, it } from 'vitest'
import type { AgentActivity, OpenBotAgent, OpenBotRoutine, OpenBotState, Project } from '@shared/contract'
import { groupOpenBotAgents, nextRoutineRun, openBotAgents, openBotRowId, routineTimezone, showsOpenBot } from './openbotRules'
import { buildFlow, chooseFlow, flowCounts, flowRows, flowTiles } from './flow'

const now = 2 * 86_400_000
const bot = (id: string, patch: Partial<OpenBotAgent> = {}): OpenBotAgent => ({
  id, name: id, role: 'Reviewer', avatar: { shape: 'cercle', expression: 'neutre', color: '#804020' }, agent: null, provider: 'unknown', state: 'idle', since: now,
  task: '', routineId: null, steps: [], next: [], question: null, failure: null, reachable: false, chatVersion: 0, requests: [], ...patch
})
const project: Project = { id: 'p', name: 'Repo', path: '/repo', collapsed: false, color: null, isGitRepo: true,
  worktrees: [{ id: 'w', projectId: 'p', name: 'main', branch: 'main', path: '/repo', isPrimary: true, changes: { files: 1, additions: 5, deletions: 0 } }] }
const hiveAgent = (state: AgentActivity['state']): AgentActivity => ({
  id: 'hive', terminalId: 't', worktreeId: 'w', parentId: null, agent: 'claude', title: 'Hive agent',
  state, since: now, steps: [], next: [], question: null, failure: null
})
const rows = (state: AgentActivity['state']) => flowRows(buildFlow([project], [hiveAgent(state)], []))

it('groups only visible activity and keeps the original OpenBot order', () => {
  const agents = [
    bot('idle'), bot('working', { state: 'working' }), bot('old', { state: 'done', since: now - 86_400_001 }),
    bot('question', { state: 'needs-input' }), bot('failed', { state: 'failed' }), bot('stopped', { state: 'stopped' }),
    bot('recent', { state: 'done', since: now - 86_400_000 })
  ]
  const grouped = groupOpenBotAgents(agents, now)
  expect(grouped.active.map(a => a.id)).toEqual(['working', 'question', 'failed', 'stopped', 'recent'])
  expect(grouped.quiet.map(a => a.id)).toEqual(['idle', 'old'])
})

it('hides absent and unreadable data but keeps closed agents', () => {
  for (const status of ['absent', 'unreadable', 'closed', 'running'] as const) {
    const state: OpenBotState = { status, agents: [bot('a')], routines: [] }
    expect(showsOpenBot(state)).toBe(status !== 'absent')
    expect(openBotAgents(state)).toEqual(status === 'closed' || status === 'running' ? state.agents : [])
  }
})

it('prefers active Hive agents and retains an explicit OpenBot choice through live updates', () => {
  const bots = [bot('ask', { state: 'needs-input' }), bot('run', { state: 'working' })]
  expect(chooseFlow(rows('working'), null, bots, now)?.agentId).toBe('hive')
  expect(chooseFlow(rows('needs-input'), null, bots, now)?.agentId).toBe('hive')
  const chosen = chooseFlow(rows('idle'), null, bots, now)
  expect(chosen).toEqual({ rowId: openBotRowId('ask'), agentId: 'ask' })
  expect(chooseFlow(rows('working'), chosen, [bot('ask', { state: 'idle' })], now)).toEqual(chosen)
  expect(chooseFlow(rows('working'), chosen, [], now)?.agentId).toBe('hive')
})

it('counts both sources and omits worktree changes for a bot selection', () => {
  const selected = bot('selected', { state: 'working', next: ['Report'] })
  const bots = [selected, bot('ask', { state: 'needs-input' }), bot('stop', { state: 'stopped' }), bot('old')]
  const all = rows('working')
  expect(Object.fromEntries(flowCounts(all, bots).map(c => [c.state, c.count]))).toEqual({
    'needs-input': 1, working: 2, failed: 0, stopped: 1, idle: 1
  })
  expect(flowTiles(undefined, undefined, all, [], selected, bots, true)).toEqual({
    worktrees: true, main: true, next: true, subagents: false, changes: false, needs: true, pulls: false
  })
})

it('labels past runs as missed, future ones as next, and prioritizes paused', () => {
  const routine: OpenBotRoutine = {
    id: 'r', name: 'Routine', agentId: 'a', agentName: 'A', active: true, schedule: 'Daily',
    timezone: 'UTC', nextRunAt: now - 1, lastRun: null
  }
  expect(nextRoutineRun(routine, now)).toEqual({ label: 'Missed', at: now - 1 })
  expect(nextRoutineRun({ ...routine, nextRunAt: now + 1 }, now)).toEqual({ label: 'Next run', at: now + 1 })
  expect(nextRoutineRun({ ...routine, active: false }, now)).toEqual({ label: 'Paused', at: null })
  expect(nextRoutineRun({ ...routine, nextRunAt: null }, now)).toEqual({ label: 'No next run', at: null })
  expect(routineTimezone('Etc/UTC', 'UTC')).toBeNull()
  expect(routineTimezone('America/Argentina/Buenos_Aires', 'UTC')).toBe('America/Argentina/Buenos_Aires')
})
