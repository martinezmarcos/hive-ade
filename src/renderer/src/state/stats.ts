import type { AgentId, SpendRow, StatsState, TokenCounts } from '@shared/contract'

export type Period = 'today' | 'week' | 'monthRolling' | 'month' | 'all' | 'custom'
export type CustomRange = { from: string; to: string }
export type TimeGrouping = 'day' | 'week' | 'month'
type DayRange = { first: string | null; last: string }
export type Breakdown = 'provider' | 'model' | 'accountId' | 'projectId'
export type StatsFilters = {
  accountId?: string | null
  projectId?: string | null
  provider?: AgentId
  model?: string
  source?: 'hive' | 'openbot'
}

export const tokenTotal = (row: TokenCounts) => row.input + row.output + row.cacheRead + row.cacheWrite

export function localDay(at: number | Date) {
  const date = new Date(at)
  const year = String(date.getFullYear()).padStart(4, '0')
  return year + '-' + [date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}

const localDate = (day: string) => new Date(day + 'T00:00:00')

function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && localDay(localDate(day)) === day
}

export function periodRange(period: Period, now: number, custom?: CustomRange): DayRange | null {
  if (period === 'custom') {
    if (!custom || !validDay(custom.from) || !validDay(custom.to) || custom.from > custom.to) return null
    return { first: custom.from, last: custom.to }
  }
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

function addTokens(total: SpendTotal, row: TokenCounts & { cost: number }) {
  total.input += row.input
  total.output += row.output
  total.cacheRead += row.cacheRead
  total.cacheWrite += row.cacheWrite
  total.cost += row.cost
}

function addSpend(total: SpendTotal, row: SpendRow, unpriced: ReadonlySet<string>) {
  addTokens(total, row)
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

export function hasOpenBotStats(state: StatsState) {
  return [state.spend, state.sessions, state.activity, state.pullRequests].some(rows => rows.some(row => row.openbot))
}

export function summarizeStats(state: StatsState, period: Period, filters: StatsFilters, now: number, custom?: CustomRange) {
  const range = periodRange(period, now, custom)
  const inRange = (day: string) => range !== null && day <= range.last && (range.first === null || day >= range.first)
  const inScope = (row: Pick<SpendRow, 'accountId' | 'projectId' | 'openbot'>, provider: AgentId) =>
    matches(row.projectId, filters.projectId) && matches(provider, filters.provider) && matches(row.accountId, filters.accountId) &&
    (filters.source === undefined || row.openbot === (filters.source === 'openbot'))

  const spend = state.spend.filter(row => inRange(row.day) && inScope(row, row.provider) && matches(row.model, filters.model))
  const unpriced = new Set(state.unpriced)
  const total = emptySpend()
  for (const row of spend) addSpend(total, row, unpriced)

  // Activity and pull requests carry no model attribution.
  const activity = filters.model === undefined ? state.activity.filter(row => inRange(row.day) && inScope(row, row.agentId)).reduce(
    (sum, row) => ({ agentsStarted: sum.agentsStarted + row.agentsStarted, workMs: sum.workMs + row.workMs }),
    { agentsStarted: 0, workMs: 0 }
  ) : null
  const pullRequests = filters.model === undefined ? state.pullRequests.filter(row => inRange(localDay(row.at)) && inScope(row, row.provider))
    .sort((a, b) => b.at - a.at) : null
  const sessions = state.sessions.filter(row => inScope(row, row.provider) && matches(row.model, filters.model) && (
    row.end > 0 ? inRange(localDay(row.end)) : period === 'all'
  ))

  return { range, spend, total, activity, pullRequests, sessions, unpriced }
}

function bucketStart(day: string, grouping: TimeGrouping) {
  const date = localDate(day)
  if (grouping === 'week') date.setDate(date.getDate() - (date.getDay() + 6) % 7)
  if (grouping === 'month') date.setDate(1)
  return date
}

export function timeSpend(
  rows: SpendRow[], range: DayRange | null, grouping: TimeGrouping, by: Breakdown, unpriced: ReadonlySet<string>
) {
  if (!range) return []
  const buckets = new Map<string, SpendRow[]>()
  let first = range.first
  for (const row of rows) {
    if (row.day > range.last || (range.first !== null && row.day < range.first)) continue
    const day = localDay(bucketStart(row.day, grouping))
    const bucket = buckets.get(day) ?? []
    bucket.push(row)
    buckets.set(day, bucket)
    if (range.first === null && (first === null || row.day < first)) first = row.day
  }
  if (first === null) return []
  const periods = []
  const last = localDay(bucketStart(range.last, grouping))
  // Advance on the local calendar so DST doesn't shift the report boundaries.
  for (const date = bucketStart(first, grouping); localDay(date) <= last;) {
    const day = localDay(date)
    const groups = groupSpend(buckets.get(day) ?? [], by, unpriced)
    const total = emptySpend()
    for (const group of groups.values()) {
      addTokens(total, group)
      total.priced ||= group.priced
      total.unpriced ||= group.unpriced
    }
    periods.push({ day, total, groups })
    if (grouping === 'month') date.setMonth(date.getMonth() + 1)
    else date.setDate(date.getDate() + (grouping === 'week' ? 7 : 1))
  }
  return periods
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const shortNumber = (value: number) => compact.format(value)
export const shortCost = (value: number) => value > 0 && value < 0.01 ? '<$0.01' : dollars.format(value)

export function cacheShare(row: TokenCounts) {
  const input = row.input + row.cacheRead + row.cacheWrite
  return input ? row.cacheRead / input : 0
}

export function formatShare(share: number) {
  return (share === 1 ? 100 : Math.min(99.9, Math.round(share * 1000) / 10)) + '%'
}

export function dailyIntensity(stats: ReturnType<typeof summarizeStats>, since: number | null) {
  const range = stats.range
  const days = timeSpend(stats.spend, range && {
    ...range, first: range.first ?? (since === null ? null : localDay(since))
  }, 'day', 'provider', stats.unpriced)
  let best = days.find(day => tokenTotal(day.total) > 0)
  for (const day of days) {
    if (best && tokenTotal(day.total) > tokenTotal(best.total)) best = day
  }
  const max = best ? tokenTotal(best.total) : 0
  return {
    best,
    activeDays: days.filter(day => tokenTotal(day.total) > 0).length,
    days: days.map(day => ({
      ...day, level: max ? Math.ceil(tokenTotal(day.total) / max * 4) : 0
    }))
  }
}

export function agentUsage(state: StatsState, ids: AgentId[], period: Period, filters: StatsFilters, now: number, custom?: CustomRange) {
  const all = summarizeStats(state, period, { ...filters, provider: undefined }, now, custom)
  const tokens = tokenTotal(all.total)
  return ids.map(id => {
    const stats = summarizeStats(state, period, { ...filters, provider: id }, now, custom)
    const models = [...groupSpend(stats.spend, 'model', stats.unpriced)]
      .sort((a, b) => tokenTotal(b[1]) - tokenTotal(a[1]))
    return {
      id, ...stats, model: models[0]?.[0],
      share: tokens ? tokenTotal(stats.total) / tokens : 0
    }
  })
}
