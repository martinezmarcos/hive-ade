import { expect, it } from 'vitest'
import type { SpendRow, StatsState } from '@shared/contract'
import { agentUsage, cacheShare, dailyIntensity, formatShare, groupSpend, hasOpenBotStats, localDay, periodRange, shortCost, shortNumber, summarizeStats, timeSpend, tokenTotal } from './stats'

const now = new Date(2026, 2, 10, 12).getTime()
const row = (overrides: Partial<SpendRow> = {}): SpendRow => ({
  openbot: false, day: '2026-03-10', provider: 'claude', model: 'opus', accountId: 'a', projectId: 'p', folder: '/project',
  input: 1, output: 2, cacheRead: 3, cacheWrite: 4, messages: 1, cost: 1.25,
  ...overrides
})
const state: StatsState = {
  since: null, updatedAt: null, status: 'ready', progress: null, unpriced: ['nova'], measured: ['claude', 'codex', 'opencode'],
  spend: [
    row(),
    row({ day: '2026-03-04', provider: 'codex', model: 'nova', accountId: null, projectId: null, cost: 0 }),
    row({ day: '2026-03-03', cost: 2.50 }),
    row({ day: '2026-02-28', cost: 4 }),
    row({ day: '2026-02-10', cost: 8 }),
    row({ day: '2026-02-08', cost: 16 })
  ],
  activity: [
    { openbot: false, day: '2026-03-10', projectId: 'p', agentId: 'claude', accountId: 'a', agentsStarted: 2, workMs: 90_000 },
    { openbot: false, day: '2026-03-04', projectId: null, agentId: 'codex', accountId: null, agentsStarted: 4, workMs: 120_000 },
    { openbot: false, day: '2026-03-03', projectId: 'p', agentId: 'claude', accountId: 'a', agentsStarted: 8, workMs: 240_000 }
  ],
  pullRequests: [
    { openbot: false, url: 'older', at: new Date(2026, 2, 3).getTime(), projectId: 'p', provider: 'claude', accountId: 'a' },
    { openbot: false, url: 'codex', at: new Date(2026, 2, 4).getTime(), projectId: null, provider: 'codex', accountId: null },
    { openbot: false, url: 'claude', at: now, projectId: 'p', provider: 'claude', accountId: 'a' }
  ],
  sessions: [
    { ...row(), id: 'across-midnight', branch: 'main', start: new Date(2026, 2, 9, 23).getTime(), end: new Date(2026, 2, 10).getTime() },
    { ...row({ provider: 'codex', model: 'nova', accountId: null, projectId: null, cost: 0 }), id: 'outside', branch: null, start: now, end: now }
  ]
}

it('sums all token categories and known costs for each period', () => {
  for (const [period, tokens, cost] of [
    ['today', 10, 1.25], ['week', 20, 1.25], ['monthRolling', 50, 15.75], ['month', 30, 3.75], ['all', 60, 31.75]
  ] as const) {
    const { total } = summarizeStats(state, period, {}, now)
    expect(tokenTotal(total)).toBe(tokens)
    expect(total).toMatchObject({ input: tokens / 10, output: tokens / 5, cacheRead: tokens * 0.3, cacheWrite: tokens * 0.4, cost })
  }
})

it('intersects account, project and provider filters and keeps unknown prices visible', () => {
  const { spend, total, activity, pullRequests } = summarizeStats(state, 'week', {
    accountId: null, projectId: null, provider: 'codex'
  }, now)
  expect(spend.map(item => item.day)).toEqual(['2026-03-04'])
  expect(total).toMatchObject({ priced: false, unpriced: true, cost: 0 })
  expect(tokenTotal(total)).toBe(10)
  expect(activity).toEqual({ agentsStarted: 4, workMs: 120_000 })
  expect(pullRequests?.map(pr => pr.url)).toEqual(['codex'])
  expect(groupSpend(state.spend, 'model', new Set(state.unpriced)).get('opus')?.cost).toBe(31.75)
  expect(groupSpend(state.spend, 'accountId', new Set(state.unpriced)).get(null)?.unpriced).toBe(true)
  expect(groupSpend(state.spend, 'projectId', new Set(state.unpriced)).get('p')?.input).toBe(5)
})

it('scopes all five totals to the intersection of the period and each filter', () => {
  const week = summarizeStats(state, 'week', {}, now)
  expect(week.activity).toEqual({ agentsStarted: 6, workMs: 210_000 })
  expect(week.pullRequests?.map(pr => pr.url)).toEqual(['claude', 'codex'])

  for (const filters of [{ accountId: 'a' }, { projectId: 'p' }, { provider: 'claude' }] as const) {
    const { total, activity, pullRequests, sessions } = summarizeStats(state, 'week', filters, now)
    expect(total.cost).toBe(1.25)
    expect(tokenTotal(total)).toBe(10)
    expect(activity).toEqual({ agentsStarted: 2, workMs: 90_000 })
    expect(pullRequests?.map(pr => pr.url)).toEqual(['claude'])
    expect(sessions.map(s => s.id)).toEqual(['across-midnight'])
  }

  const { total, activity, pullRequests } = summarizeStats(state, 'week', { accountId: 'a', provider: 'codex' }, now)
  expect(total.cost).toBe(0)
  expect(tokenTotal(total)).toBe(0)
  expect(activity).toEqual({ agentsStarted: 0, workMs: 0 })
  expect(pullRequests).toEqual([])
})

it('includes activity from agents without spend or pull request data', () => {
  const { total, activity, pullRequests } = summarizeStats({
    ...state,
    activity: [...state.activity, {
      openbot: false, day: '2026-03-10', projectId: 'p', agentId: 'antigravity', accountId: 'ag', agentsStarted: 1, workMs: 30_000
    }]
  }, 'week', { provider: 'antigravity', accountId: 'ag' }, now)
  expect(total.cost).toBe(0)
  expect(tokenTotal(total)).toBe(0)
  expect(activity).toEqual({ agentsStarted: 1, workMs: 30_000 })
  expect(pullRequests).toEqual([])
})

it('uses local midnight for sessions and keeps intervening local days in the chart', () => {
  const midnight = new Date(2026, 2, 10).getTime()
  expect(localDay(midnight - 1)).toBe('2026-03-09')
  expect(localDay(midnight)).toBe('2026-03-10')
  expect(summarizeStats(state, 'today', { accountId: 'a' }, midnight - 1).sessions).toEqual([])
  expect(summarizeStats(state, 'today', { accountId: 'a' }, midnight).sessions.map(s => s.id)).toEqual(['across-midnight'])

  const { spend, range, unpriced } = summarizeStats(state, 'week', {}, now)
  expect(timeSpend(spend, range, 'day', 'model', unpriced).map(bucket => [bucket.day, tokenTotal(bucket.total), bucket.total.cost])).toEqual([
    ['2026-03-04', 10, 0], ['2026-03-05', 0, 0], ['2026-03-06', 0, 0], ['2026-03-07', 0, 0],
    ['2026-03-08', 0, 0], ['2026-03-09', 0, 0], ['2026-03-10', 10, 1.25]
  ])
  expect(periodRange('month', new Date(2026, 0, 1).getTime())?.first).toBe('2026-01-01')
})

it('applies the model filter to spend and sessions without attributing activity or pull requests to a model', () => {
  const stats = summarizeStats(state, 'week', { model: 'nova' }, now)
  expect(stats.spend.map(item => item.provider)).toEqual(['codex'])
  expect(stats.sessions.map(item => item.id)).toEqual(['outside'])
  expect(stats.total).toMatchObject({ input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cost: 0, unpriced: true })
  expect(stats.activity).toBeNull()
  expect(stats.pullRequests).toBeNull()

  const { spend, sessions } = summarizeStats(state, 'week', { model: 'nova', provider: 'claude', accountId: 'a', projectId: 'p' }, now)
  expect(spend).toEqual([])
  expect(sessions).toEqual([])
})

it('includes the full custom range at local midnight and excludes both neighboring days', () => {
  const from = new Date(2026, 2, 8).getTime()
  const after = new Date(2026, 2, 11).getTime()
  const edges = [
    { id: 'before', at: from - 1 }, { id: 'first', at: from },
    { id: 'last', at: after - 1 }, { id: 'after', at: after }
  ]
  const snapshot: StatsState = {
    ...state,
    spend: edges.map(({ at }) => row({ day: localDay(at) })),
    sessions: edges.map(({ id, at }) => ({ ...row(), id, branch: null, start: at, end: at })),
    pullRequests: edges.map(({ id, at }) => ({ ...state.pullRequests[0]!, url: id, at })),
    activity: edges.map(({ at }) => ({ ...state.activity[0]!, day: localDay(at) }))
  }
  const stats = summarizeStats(snapshot, 'custom', {}, now, { from: '2026-03-08', to: '2026-03-10' })
  expect(stats.spend.map(item => item.day)).toEqual(['2026-03-08', '2026-03-10'])
  expect(stats.sessions.map(item => item.id)).toEqual(['first', 'last'])
  expect(stats.pullRequests?.map(item => item.url)).toEqual(['last', 'first'])
  expect(stats.activity).toEqual({ agentsStarted: 4, workMs: 180_000 })
  expect(summarizeStats(snapshot, 'custom', {}, now, { from: '2026-03-08', to: '2026-03-08' }).sessions
    .map(item => item.id)).toEqual(['first'])
  expect(periodRange('custom', now, { from: '2026-03-10', to: '2026-03-08' })).toBeNull()
  expect(periodRange('custom', now, { from: '2026-02-30', to: '2026-03-10' })).toBeNull()
})

it('groups local Sundays and Mondays into Monday-start weeks across the DST boundary', () => {
  const dates = [new Date(2026, 2, 8, 23, 59), new Date(2026, 2, 9), new Date(2026, 2, 15, 23, 59), new Date(2026, 2, 16)]
  const spend = dates.map((date, index) => row({ day: localDay(date), provider: index === 1 ? 'opencode' : 'claude' }))
  const range = { first: '2026-03-08', last: '2026-03-16' }
  const weeks = timeSpend(spend, range, 'week', 'provider', new Set())
  expect(weeks.map(bucket => [bucket.day, tokenTotal(bucket.total), bucket.total.cost])).toEqual([
    ['2026-03-02', 10, 1.25], ['2026-03-09', 20, 2.50], ['2026-03-16', 10, 1.25]
  ])
  expect(weeks[1]?.groups.get('opencode')).toMatchObject({ input: 1, cost: 1.25 })
  expect(weeks[1]?.groups.get('claude')).toMatchObject({ input: 1, cost: 1.25 })
})

it('groups by local calendar month across a year boundary and keeps empty months', () => {
  const dates = [new Date(2025, 11, 31, 23, 59), new Date(2026, 0, 1), new Date(2026, 0, 31, 23, 59), new Date(2026, 2, 1)]
  const spend = dates.map(date => row({ day: localDay(date) }))
  const months = timeSpend(spend, { first: null, last: '2026-03-10' }, 'month', 'model', new Set())
  expect(months.map(bucket => [bucket.day, tokenTotal(bucket.total), bucket.total.cost])).toEqual([
    ['2025-12-01', 10, 1.25], ['2026-01-01', 20, 2.50], ['2026-02-01', 0, 0], ['2026-03-01', 10, 1.25]
  ])
})

it('formats compact token counts and dollar amounts', () => {
  expect([0, 999, 1250, 1_234_000, 2_340_000_000].map(shortNumber)).toEqual(['0', '999', '1.3K', '1.2M', '2.3B'])
  expect([0, 0.004, 3.4, 1234.56].map(shortCost)).toEqual(['$0.00', '<$0.01', '$3.40', '$1,234.56'])
})

it('counts only days with tokens and assigns relative daily intensity levels', () => {
  const snapshot = { ...state, spend: [
    row({ day: '2026-03-04', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }),
    row({ day: '2026-03-05', input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }),
    row({ day: '2026-03-06', input: 5, output: 0, cacheRead: 0, cacheWrite: 0 }),
    row({ day: '2026-03-07', input: 7, output: 0, cacheRead: 0, cacheWrite: 0 }),
    row({ day: '2026-03-10' })
  ] }
  const intensity = dailyIntensity(summarizeStats(snapshot, 'week', {}, now), null)
  expect(intensity.activeDays).toBe(4)
  expect(intensity.best?.day).toBe('2026-03-10')
  expect(intensity.days.map(day => day.level)).toEqual([0, 1, 2, 3, 0, 0, 4])
  const empty = dailyIntensity(summarizeStats(snapshot, 'week', { model: 'missing' }, now), null)
  expect(empty.activeDays).toBe(0)
  expect(empty.best).toBeUndefined()
  expect(empty.days.every(day => day.level === 0)).toBe(true)
})

it('computes cache share from input categories and reserves 100% for exact shares', () => {
  expect(cacheShare(row())).toBe(3 / 8)
  expect(cacheShare(row({ input: 0, cacheRead: 0, cacheWrite: 0 }))).toBe(0)
  expect(formatShare(cacheShare(row({ input: 1, cacheRead: 9999, cacheWrite: 0 })))).toBe('99.9%')
  expect(formatShare(cacheShare(row({ input: 0, cacheRead: 9999, cacheWrite: 0 })))).toBe('100%')
})

it('compares every agent while respecting the other filters', () => {
  const ids = ['claude', 'codex', 'antigravity'] as const
  const compared = agentUsage(state, [...ids], 'week', { provider: 'claude' }, now)
  expect(compared.map(agent => [agent.id, agent.share, agent.model, agent.sessions.length])).toEqual([
    ['claude', 0.5, 'opus', 1], ['codex', 0.5, 'nova', 1], ['antigravity', 0, undefined, 0]
  ])
  expect(agentUsage(state, [...ids], 'week', { provider: 'codex', accountId: 'a' }, now).map(agent => agent.share)).toEqual([1, 0, 0])
  expect(agentUsage(state, [...ids], 'week', { model: 'missing' }, now).map(agent => agent.share)).toEqual([0, 0, 0])
})

it('filters every stats collection by OpenBot source and intersects the other filters', () => {
  const mixed: StatsState = {
    ...state,
    spend: [row(), row({ openbot: true, cost: 7 })],
    sessions: [state.sessions[0]!, { ...state.sessions[0]!, id: 'bot', openbot: true }],
    activity: [state.activity[0]!, { ...state.activity[0]!, openbot: true, agentsStarted: 3 }],
    pullRequests: [state.pullRequests[2]!, { ...state.pullRequests[2]!, url: 'bot', openbot: true }]
  }
  expect(hasOpenBotStats(state)).toBe(false)
  expect(hasOpenBotStats(mixed)).toBe(true)
  for (const key of ['spend', 'sessions', 'activity', 'pullRequests'] as const) {
    expect(hasOpenBotStats({ ...state, [key]: mixed[key] })).toBe(true)
  }
  const hive = summarizeStats(mixed, 'week', { source: 'hive' }, now)
  const bot = summarizeStats(mixed, 'week', { source: 'openbot' }, now)
  const all = summarizeStats(mixed, 'week', {}, now)
  expect([hive.total.cost, bot.total.cost, all.total.cost]).toEqual([1.25, 7, 8.25])
  expect([hive.activity?.agentsStarted, bot.activity?.agentsStarted, all.activity?.agentsStarted]).toEqual([2, 3, 5])
  expect(hive.sessions.map(s => s.id)).toEqual(['across-midnight'])
  expect(bot.sessions.map(s => s.id)).toEqual(['bot'])
  expect(hive.pullRequests?.map(pr => pr.url)).toEqual(['claude'])
  expect(bot.pullRequests?.map(pr => pr.url)).toEqual(['bot'])
  expect(all.sessions).toHaveLength(2)
  expect(all.pullRequests).toHaveLength(2)
  const other = summarizeStats(mixed, 'week', { source: 'openbot', provider: 'codex' }, now)
  expect(other.spend).toEqual([])
  expect(other.sessions).toEqual([])
  expect(other.activity?.agentsStarted).toBe(0)
  expect(other.pullRequests).toEqual([])
})
