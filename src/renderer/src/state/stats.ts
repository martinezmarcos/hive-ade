import type { AgentId, SpendRow, StatsState, TokenCounts } from '@shared/contract'

export type Period = 'today' | 'week' | 'monthRolling' | 'month' | 'all'
export type Breakdown = 'model' | 'accountId' | 'projectId'
export type StatsFilters = {
  accountId?: string | null
  projectId?: string | null
  provider?: AgentId
}

export const tokenTotal = (row: TokenCounts) => row.input + row.output + row.cacheRead + row.cacheWrite

export function localDay(at: number | Date) {
  const date = new Date(at)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}

export function periodRange(period: Period, now: number) {
  const start = new Date(now)
  if (period === 'week') start.setDate(start.getDate() - 6)
  if (period === 'monthRolling') start.setDate(start.getDate() - 29)
  if (period === 'month') start.setDate(1)
  return { first: period === 'all' ? null : localDay(start), last: localDay(now) }
}

export type SpendTotal = TokenCounts & { cost: number; priced: boolean; unpriced: boolean }
const emptySpend = (): SpendTotal => ({
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, priced: false, unpriced: false
})

function addSpend(total: SpendTotal, row: SpendRow, unpriced: ReadonlySet<string>) {
  total.input += row.input
  total.output += row.output
  total.cacheRead += row.cacheRead
  total.cacheWrite += row.cacheWrite
  total.cost += row.cost
  if (unpriced.has(row.model)) total.unpriced = true
  else total.priced = true
}

export function groupSpend(rows: SpendRow[], by: Breakdown, unpriced: ReadonlySet<string>) {
  const groups = new Map<string | null, SpendTotal>()
  for (const row of rows) {
    const key = row[by]
    const group = groups.get(key) ?? emptySpend()
    addSpend(group, row, unpriced)
    groups.set(key, group)
  }
  return groups
}

function matches<T>(value: T, filter: T | undefined) {
  return filter === undefined || value === filter
}

export function summarizeStats(state: StatsState, period: Period, filters: StatsFilters, now: number) {
  const range = periodRange(period, now)
  const inRange = (day: string) => day <= range.last && (range.first === null || day >= range.first)
  const inScope = (row: Pick<SpendRow, 'accountId' | 'projectId'>, provider: AgentId) =>
    matches(row.projectId, filters.projectId) && matches(provider, filters.provider) && matches(row.accountId, filters.accountId)

  const spend = state.spend.filter(row => inRange(row.day) && inScope(row, row.provider))
  const unpriced = new Set(state.unpriced)
  const total = emptySpend()
  for (const row of spend) addSpend(total, row, unpriced)

  const activity = state.activity.filter(row => inRange(row.day) && inScope(row, row.agentId)).reduce(
    (sum, row) => ({ agentsStarted: sum.agentsStarted + row.agentsStarted, workMs: sum.workMs + row.workMs }),
    { agentsStarted: 0, workMs: 0 }
  )
  const pullRequests = state.pullRequests.filter(row => inRange(localDay(row.at)) && inScope(row, row.provider))
    .sort((a, b) => b.at - a.at)
  const sessions = state.sessions.filter(row => inScope(row, row.provider) && (
    row.end > 0 ? inRange(localDay(row.end)) : period === 'all'
  ))

  return { range, spend, total, activity, pullRequests, sessions, unpriced }
}

export function dailySpend(
  rows: SpendRow[], range: ReturnType<typeof periodRange>, by: Breakdown, unpriced: ReadonlySet<string>
) {
  const buckets = new Map<string, SpendRow[]>()
  let first = range.first
  for (const row of rows) {
    const bucket = buckets.get(row.day) ?? []
    bucket.push(row)
    buckets.set(row.day, bucket)
    if (range.first === null && (first === null || row.day < first)) first = row.day
  }
  if (first === null) return []
  const days = []
  // Advance on the local calendar so 23- and 25-hour days keep their own bucket.
  for (const date = new Date(first + 'T00:00:00'); localDay(date) <= range.last; date.setDate(date.getDate() + 1)) {
    const day = localDay(date)
    const spend = buckets.get(day) ?? []
    days.push({
      day,
      cost: spend.reduce((cost, row) => cost + row.cost, 0),
      tokens: spend.reduce((tokens, row) => tokens + tokenTotal(row), 0),
      groups: groupSpend(spend, by, unpriced)
    })
  }
  return days
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const shortNumber = (value: number) => compact.format(value)
export const shortCost = (value: number) => value > 0 && value < 0.01 ? '<$0.01' : dollars.format(value)
