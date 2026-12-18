import { describe, expect, it } from 'vitest'
import type { AgentActivity, Project, PullRequest, Worktree } from '@shared/contract'
import { activityTimeLabel, buildFlow, chooseFlow, flowRows, flowTiles, pullSubtitle, questionsFor, quietProjectForChoice, rootAgents, sortPulls, stepDuration, subagents, visiblePulls } from './flow'

const tree = (id: string, changes: Worktree['changes'] = null): Worktree => ({
  id, projectId: 'p', name: id, branch: id, path: '/repo/' + id, isPrimary: id === 'main', changes
})
const project: Project = {
  id: 'p', name: 'Repo', path: '/repo', collapsed: false, color: null, isGitRepo: true,
  worktrees: [tree('main', { files: 2, additions: 10, deletions: 3 }), tree('feature'), tree('quiet')]
}
const agent = (id: string, patch: Partial<AgentActivity> = {}): AgentActivity => ({
  id, title: id, terminalId: id, worktreeId: 'main', parentId: null, agent: 'codex', state: 'working',
  since: 0, steps: [], next: [], question: null, failure: null, ...patch
})
const pull = (number: number, patch: Partial<PullRequest> = {}): PullRequest => ({
  projectId: project.id, number, title: 'Change ' + number, url: 'https://github.com/acme/repo/pull/' + number,
  branch: 'main', state: 'open', review: null, checks: null, updatedAt: number, ...patch
})
const rows = (activities: AgentActivity[], pulls: PullRequest[] = []) => flowRows(buildFlow([project], activities, pulls))

describe('Flow selection', () => {
  it('chooses questions first, then a working agent, then the latest activity', () => {
    const idle = agent('idle', { state: 'idle', since: 100 })
    const active = agent('active', { worktreeId: 'feature', since: 20 })
    const waiting = agent('question', { worktreeId: 'quiet', state: 'needs-input', since: 1 })
    expect(chooseFlow(rows([idle, active, waiting]), null)).toEqual({ rowId: 'tree:quiet', agentId: 'question' })
    expect(chooseFlow(rows([idle, active]), null)).toEqual({ rowId: 'tree:feature', agentId: 'active' })
    expect(chooseFlow(rows([idle, { ...active, state: 'done' }]), null)).toEqual({ rowId: 'tree:main', agentId: 'idle' })
  })
  it('uses the latest real step timestamp when selecting among inactive agents', () => {
    const older = agent('older', { state: 'idle', since: 100 })
    const latest = agent('latest', { worktreeId: 'feature', state: 'done', since: 10, steps: [
      { id: 'step', title: 'Tests', status: 'done', startedAt: 20, endedAt: 200, lines: [], more: false }
    ] })
    expect(chooseFlow(rows([older, latest]), null)).toEqual({ rowId: 'tree:feature', agentId: 'latest' })
  })
  it('keeps a chosen agent and worktree through activity changes', () => {
    const selection = { rowId: 'tree:main', agentId: 'chosen' }
    const updated = rows([agent('chosen', { state: 'done' }), agent('new', { worktreeId: 'feature', state: 'needs-input' })])
    expect(chooseFlow(updated, selection)).toEqual(selection)
    expect(chooseFlow(rows([agent('replacement')]), selection)).toEqual({ rowId: 'tree:main', agentId: 'replacement' })
    expect(chooseFlow(rows([]), selection)).toEqual({ rowId: 'tree:main', agentId: null })
  })
  it('chooses again when a worktree disappears and handles no data', () => {
    const selection = { rowId: 'tree:removed', agentId: 'removed' }
    expect(chooseFlow(rows([agent('new', { worktreeId: 'feature' })]), selection)).toEqual({ rowId: 'tree:feature', agentId: 'new' })
    expect(chooseFlow([], selection)).toBeNull()
  })
})

describe('Flow grouping and optional tiles', () => {
  it('joins pull requests to their worktree and groups quiet branches and omits ended standalone PRs', () => {
    const joined = pull(42, { branch: 'feature' })
    const standalone = pull(41, { branch: 'another' })
    const ended = pull(40, { branch: 'old', state: 'merged' })
    const [group] = buildFlow([project], [agent('a'), agent('gone', { worktreeId: 'removed' })], [joined, standalone, ended])
    expect(group?.active.map(r => r.id)).toEqual(['tree:main', 'tree:feature', 'pull:p:41'])
    expect(group?.quiet.map(r => r.id)).toEqual(['tree:quiet'])
    expect(group?.active[1]?.pulls).toEqual([joined])
    expect(group?.active[0]?.agents.map(a => a.id)).toEqual(['a'])
    expect(buildFlow([project], [], [pull(42, { branch: 'feature', state: 'closed' })])[0]?.quiet.map(r => r.id)).toEqual(['tree:main', 'tree:feature', 'tree:quiet'])
  })
  it('shows no tiles without data and only graph and main for an empty worktree', () => {
    expect(flowTiles(undefined, undefined, [], [])).toEqual({ worktrees: false, main: false, next: false, subagents: false, changes: false, needs: false, pulls: false })
    const all = rows([])
    const quiet = all.find(r => r.id === 'tree:quiet')!
    expect(flowTiles(quiet, undefined, all, [])).toEqual({ worktrees: true, main: true, next: false, subagents: false, changes: false, needs: false, pulls: false })
  })
  it('shows changes and PRs for a worktree without an agent, without agent-specific tiles', () => {
    const pulls = [pull(42)]
    const all = rows([], pulls)
    const main = all.find(r => r.id === 'tree:main')!
    expect(flowTiles(main, undefined, all, pulls)).toEqual({ worktrees: true, main: true, next: false, subagents: false, changes: true, needs: false, pulls: true })
    expect(flowTiles(undefined, undefined, [], pulls)).toEqual({ worktrees: false, main: false, next: false, subagents: false, changes: false, needs: false, pulls: true })
  })
  it('draws only tiles with relevant data, including nested subagents and other worktree questions', () => {
    const parent = agent('parent', { next: ['Check tests'] })
    const child = agent('child', { parentId: parent.id })
    const grandchild = agent('grandchild', { parentId: child.id })
    const question = agent('question', { worktreeId: 'feature', state: 'needs-input' })
    const pulls = [pull(42)]
    const all = rows([parent, child, grandchild, question], pulls)
    const main = all.find(r => r.id === 'tree:main')!
    expect(flowTiles(main, parent, all, pulls)).toEqual({ worktrees: true, main: true, next: true, subagents: true, changes: true, needs: true, pulls: true })
    expect(subagents(main, parent)).toEqual([child])
    expect(subagents(main, child)).toEqual([grandchild])
    expect(flowTiles(main, grandchild, all, pulls).subagents).toBe(false)
    expect(rootAgents(main)).toEqual([parent])
    expect(flowTiles(all.find(r => r.id === 'tree:feature'), question, all, pulls).needs).toBe(false)
  })
  it('orders questions oldest first, excluding the selected worktree', () => {
    const all = rows([
      agent('own', { state: 'needs-input', since: 0 }),
      agent('newer', { worktreeId: 'feature', state: 'needs-input', since: 40 }),
      agent('oldest', { worktreeId: 'quiet', state: 'needs-input', since: 10 }),
      agent('working', { worktreeId: 'feature', since: 1 })
    ])
    expect(questionsFor(all, 'tree:main').map(q => q.agent.id)).toEqual(['oldest', 'newer'])
  })
  it('puts open PRs before ended PRs and preserves status precedence', () => {
    expect(sortPulls([pull(1, { state: 'merged', updatedAt: 100 }), pull(2), pull(3, { state: 'draft' })]).map(p => p.number)).toEqual([2, 3, 1])
    expect(pullSubtitle(pull(42, { state: 'draft', checks: 'failing' }))).toBe('Draft')
    expect(pullSubtitle(pull(42, { checks: 'running', review: 'changes-requested' }))).toBe('Changes requested')
    expect(pullSubtitle(pull(42, { checks: 'running', review: 'approved' }))).toBe('Checks running')
  })
})

describe('Flow PR list limits', () => {
  it('omits all ended standalone pulls from worktrees and quiet counts, keeping local ended pulls', () => {
    const ended = Array.from({ length: 33 }, (_, i) => pull(i + 1, { branch: 'old-' + i, state: i % 2 ? 'closed' : 'merged' }))
    const local = pull(40, { branch: 'quiet', state: 'merged' })
    const open = pull(41, { branch: 'open' })
    const draft = pull(42, { branch: 'draft', state: 'draft' })
    const [group] = buildFlow([project], [], [...ended, local, open, draft])
    expect(group?.active.map(row => row.id)).toEqual(['pull:p:41', 'pull:p:42'])
    expect(group?.quiet.map(row => row.id)).toEqual(['tree:main', 'tree:feature', 'tree:quiet'])
    expect(group?.quiet.find(row => row.id === 'tree:quiet')?.pulls).toEqual([local])
  })
  it('shows every open and draft pull followed by at most three latest ended pulls across projects', () => {
    const ended = Array.from({ length: 33 }, (_, i) => pull(i + 1, { state: i % 2 ? 'closed' : 'merged', updatedAt: 100 - i, projectId: i % 2 ? 'other' : 'p' }))
    const current = Array.from({ length: 6 }, (_, i) => pull(40 + i, { state: i % 2 ? 'draft' : 'open' }))
    expect(visiblePulls([...ended, ...current]).map(p => p.number)).toEqual([44, 42, 40, 45, 43, 41, 1, 2, 3])
    expect(visiblePulls([ended[0]!, current[0]!])).toEqual([current[0], ended[0]])
  })
})

describe('Flow quiet expansion', () => {
  it('does not expand for an automatic selection before or after activity arrives', () => {
    const before = buildFlow([project], [], [])
    const automatic = chooseFlow(flowRows(before), null)
    expect(automatic?.rowId).toBe('tree:main')
    expect(quietProjectForChoice(before, automatic?.rowId, null)).toBeUndefined()
    const after = buildFlow([project], [agent('latest', { worktreeId: 'feature' })], [])
    expect(chooseFlow(flowRows(after), null)?.rowId).toBe('tree:feature')
    expect(quietProjectForChoice(after, 'tree:feature', null)).toBeUndefined()
  })
  it('opens only the quiet group containing the explicitly chosen row', () => {
    const before = buildFlow([project], [agent('a')], [])
    expect(quietProjectForChoice(before, 'tree:main', 'tree:main')).toBeUndefined()
    const after = buildFlow([project], [], [])
    expect(quietProjectForChoice(after, 'tree:main', 'tree:main')).toBe('p')
    expect(quietProjectForChoice(after, 'tree:feature', 'tree:quiet')).toBeUndefined()
  })
})

describe('Flow time labels', () => {
  const minute = 60_000
  it.each([
    ['working', 0, 'Working for 0:00'],
    ['working', 65_000, 'Working for 1:05'],
    ['working', 59 * minute + 59_000, 'Working for 59:59'],
    ['working', 60 * minute, 'Working for 1 h'],
    ['working', 65 * minute, 'Working for 1 h 5 min'],
    ['idle', 12 * minute, 'Idle for 12 min'],
    ['idle', 12 * 60 * minute, 'Idle for 12 h'],
    ['needs-input', 0, 'Needs your answer · just now'],
    ['needs-input', 4 * minute, 'Needs your answer · 4 min'],
    ['done', 3 * 60 * minute, 'Done 3 h ago'],
    ['done', 2 * 24 * 60 * minute, 'Done 2 d ago'],
    ['done', 59_999, 'Done just now']
  ] as const)('formats %s at %i ms', (state, elapsed, expected) => {
    expect(activityTimeLabel(agent('a', { state, since: 1000 }), 1000 + elapsed)).toBe(expected)
  })
  it('keeps elapsed step durations in m:ss even past an hour', () => {
    expect(stepDuration(65 * minute + 5000)).toBe('65:05')
    expect(stepDuration(-1)).toBe('0:00')
  })
})
