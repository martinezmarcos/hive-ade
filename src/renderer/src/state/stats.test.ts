import { expect, it } from 'vitest'
import type { SpendRow, StatsState } from '@shared/contract'
import { dailySpend, groupSpend, localDay, periodRange, shortCost, shortNumber, summarizeStats, tokenTotal } from './stats'

const now = new Date(2026, 2, 10, 12).getTime()
const row = (overrides: Partial<SpendRow> = {}): SpendRow => ({
  day: '2026-03-10', provider: 'claude', model: 'opus', accountId: 'a', projectId: 'p', folder: '/project',
  input: 1, output: 2, cacheRead: 3, cacheWrite: 4, messages: 1, cost: 1.25,
  ...overrides
})
const state: StatsState = {
  since: null, updatedAt: null, status: 'ready', progress: null, unpriced: ['nova'],
  spend: [
    row(),
    row({ day: '2026-03-04', provider: 'codex', model: 'nova', accountId: null, projectId: null, cost: 0 }),
    row({ day: '2026-03-03', cost: 2.50 }),
    row({ day: '2026-02-28', cost: 4 }),
    row({ day: '2026-02-10', cost: 8 }),
    row({ day: '2026-02-08', cost: 16 })
  ],
  activity: [
    { day: '2026-03-10', projectId: 'p', agentId: 'claude', accountId: 'a', agentsStarted: 2, workMs: 90_000 },
    { day: '2026-03-04', projectId: null, agentId: 'codex', accountId: null, agentsStarted: 4, workMs: 120_000 },
    { day: '2026-03-03', projectId: 'p', agentId: 'claude', accountId: 'a', agentsStarted: 8, workMs: 240_000 }
  ],
  pullRequests: [
    { url: 'older', at: new Date(2026, 2, 3).getTime(), projectId: 'p', provider: 'claude', accountId: 'a' },
    { url: 'codex', at: new Date(2026, 2, 4).getTime(), projectId: null, provider: 'codex', accountId: null },
    { url: 'claude', at: now, projectId: 'p', provider: 'claude', accountId: 'a' }
  ],
  sessions: [
    { ...row(), id: 'across-midnight', branch: 'main', start: new Date(2026, 2, 9, 23).getTime(), end: new Date(2026, 2, 10).getTime() },
    { ...row({ provider: 'codex', accountId: null, projectId: null }), id: 'outside', branch: null, start: now, end: now }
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
  expect(pullRequests.map(pr => pr.url)).toEqual(['codex'])
  expect(groupSpend(state.spend, 'model', new Set(state.unpriced)).get('opus')?.cost).toBe(31.75)
  expect(groupSpend(state.spend, 'accountId', new Set(state.unpriced)).get(null)?.unpriced).toBe(true)
  expect(groupSpend(state.spend, 'projectId', new Set(state.unpriced)).get('p')?.input).toBe(5)
})

it('scopes all five totals to the intersection of the period and each filter', () => {
  const week = summarizeStats(state, 'week', {}, now)
  expect(week.activity).toEqual({ agentsStarted: 6, workMs: 210_000 })
  expect(week.pullRequests.map(pr => pr.url)).toEqual(['claude', 'codex'])

  for (const filters of [{ accountId: 'a' }, { projectId: 'p' }, { provider: 'claude' }] as const) {
    const { total, activity, pullRequests } = summarizeStats(state, 'week', filters, now)
    expect(total.cost).toBe(1.25)
    expect(tokenTotal(total)).toBe(10)
    expect(activity).toEqual({ agentsStarted: 2, workMs: 90_000 })
    expect(pullRequests.map(pr => pr.url)).toEqual(['claude'])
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
      day: '2026-03-10', projectId: 'p', agentId: 'opencode', accountId: null, agentsStarted: 1, workMs: 30_000
    }]
  }, 'week', { provider: 'opencode' }, now)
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
  expect(dailySpend(spend, range, 'model', unpriced).map(day => [day.day, day.tokens, day.cost])).toEqual([
    ['2026-03-04', 10, 0], ['2026-03-05', 0, 0], ['2026-03-06', 0, 0], ['2026-03-07', 0, 0],
    ['2026-03-08', 0, 0], ['2026-03-09', 0, 0], ['2026-03-10', 10, 1.25]
  ])
  expect(periodRange('month', new Date(2026, 0, 1).getTime()).first).toBe('2026-01-01')
})

it('formats compact token counts and dollar amounts', () => {
  expect([0, 999, 1250, 1_234_000, 2_340_000_000].map(shortNumber)).toEqual(['0', '999', '1.3K', '1.2M', '2.3B'])
  expect([0, 0.004, 3.4, 1234.56].map(shortCost)).toEqual(['$0.00', '<$0.01', '$3.40', '$1,234.56'])
})
