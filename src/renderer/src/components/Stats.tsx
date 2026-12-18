import { useEffect, useMemo, useRef, useState, type ReactNode, type Dispatch, type SetStateAction } from 'react'
import { create } from 'zustand'
import type { AgentId, StatsState, TokenCounts } from '@shared/contract'
import { hive } from '../api'
import { useAccounts } from '../state/accounts'
import { report, run, useData } from '../state/data'
import { watchSnapshot, type LoadFailure } from '../state/snapshot'
import {
  agentUsage, cacheShare, dailyIntensity, formatShare, groupSpend, hasOpenBotStats, localDay, shortCost, shortNumber, summarizeStats, timeSpend, tokenTotal,
  type Breakdown, type CustomRange, type Period, type SpendTotal, type StatsFilters, type TimeGrouping
} from '../state/stats'
import { AgentMark } from './AgentMark'
import { Choice } from './Choice'
import { Icon, Tool, type SymbolName } from './Icons'
import { LoadNote } from './LoadNote'
import { ScrollArea } from './ScrollArea'
import { formatBucket, StatsChart } from './StatsChart'

const periods: { value: Period; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: '7 days' },
  { value: 'monthRolling', label: '30 days' },
  { value: 'month', label: 'This month' },
  { value: 'all', label: 'All time' },
  { value: 'custom', label: 'Custom range' }
]
const breakdowns: { value: Breakdown; label: string }[] = [
  { value: 'model', label: 'By model' },
  { value: 'provider', label: 'By agent' },
  { value: 'accountId', label: 'By account' },
  { value: 'projectId', label: 'By project' }
]
const groupings = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' }
] satisfies { value: TimeGrouping; label: string }[]
const tableLabels = { model: 'Model', provider: 'Agent', accountId: 'Account', projectId: 'Project' }
const useStats = create<{
  snapshot: StatsState | null
  failure: LoadFailure | null
  period: Period
  custom: CustomRange | null
}>(() => ({ snapshot: null, failure: null, period: 'week', custom: null }))

const connectStats = () => watchSnapshot(
  receive => hive.on('stats.changed', receive),
  () => hive.stats.get(),
  snapshot => useStats.setState({ snapshot, failure: null }),
  failure => useStats.setState({ failure })
)

export function Stats() {
  const { snapshot, failure, period, custom } = useStats()
  const [filters, setFilters] = useState<StatsFilters>({})
  const accounts = useAccounts(s => s.accounts)
  const agents = useData(s => s.agents)
  const projects = useData(s => s.projects)
  const scope = [
    period === 'custom' && custom ? custom.from + ' – ' + custom.to : periods.find(option => option.value === period)?.label,
    filters.provider && (agents.find(agent => agent.id === filters.provider)?.name ?? filters.provider),
    filters.accountId === null ? 'Outside Hive' : filters.accountId && (accounts.find(account => account.id === filters.accountId)?.label ?? filters.accountId),
    filters.projectId === null ? 'Other folders' : filters.projectId && (projects.find(project => project.id === filters.projectId)?.name ?? filters.projectId),
    filters.model,
    filters.source === 'openbot' ? 'OpenBot' : filters.source === 'hive' ? 'Hive and others' : undefined
  ].filter(Boolean).join(' · ')
  const [refreshing, setRefreshing] = useState(false)
  const opened = useRef(false)
  async function refresh() {
    setRefreshing(true)
    try {
      await hive.stats.refresh()
    } catch (error) {
      report(error)
    } finally {
      setRefreshing(false)
    }
  }
  useEffect(() => {
    const disconnect = connectStats()
    // Strict Mode repeats the effect for the same opening.
    if (!opened.current) {
      opened.current = true
      void refresh()
    }
    return disconnect
  }, [])
  useEffect(() => {
    if (snapshot && !hasOpenBotStats(snapshot)) setFilters(current => current.source ? { ...current, source: undefined } : current)
  }, [snapshot])
  const scanning = snapshot?.status === 'scanning'
  return (
    <main className="view stats" aria-label="Stats & usage">
      <header className="view-head">
        <div className="stats-heading">
          <h1>Stats &amp; usage</h1>
          <div className="stats-scope">
            <span>{scope}{Object.values(filters).every(value => value === undefined) && ' · All usage'}</span>
            {(period !== 'week' || Object.values(filters).some(value => value !== undefined)) &&
              <button onClick={() => { setFilters({}); useStats.setState({ period: 'week' }) }}>Clear</button>}
          </div>
        </div>
        <div className="stats-scanning" role="status">
          {snapshot?.updatedAt != null && (
            <time dateTime={new Date(snapshot.updatedAt).toISOString()}>Read {when(snapshot.updatedAt)}</time>
          )}
          {(scanning || refreshing) && (
            <span>Reading logs…{scanning && snapshot.progress !== null && ' ' + Math.round(snapshot.progress * 100) + '%'}</span>
          )}
        </div>
        <Tool icon="refresh" title="Refresh stats" disabled={refreshing || scanning} onClick={() => void refresh()} />
      </header>
      <ScrollArea className="view-scroll">
        <div className="view-column">
          {failure && <LoadNote failure={failure} />}
          {snapshot ? <Report snapshot={snapshot} period={period} custom={custom ?? undefined} filters={filters} setFilters={setFilters} /> : !failure && <LoadNote loading="Loading stats…" />}
        </div>
      </ScrollArea>
    </main>
  )
}

const filterValue = (id: string | null | undefined) => id === undefined ? 'all' : id === null ? 'none' : 'id:' + id
const filterId = (value: string) => value === 'all' ? undefined : value === 'none' ? null : value.slice(3)

function filterOptions(ids: Iterable<string | null>, labelFor: (id: string | null) => string, all: string) {
  return [
    { value: 'all', label: all },
    ...Array.from(new Set(ids), id => ({ value: filterValue(id), label: labelFor(id) }))
      .sort((a, b) => a.label.localeCompare(b.label))
  ]
}

function Report({ snapshot, period, custom, filters, setFilters }: {
  snapshot: StatsState; period: Period; custom?: CustomRange
  filters: StatsFilters; setFilters: Dispatch<SetStateAction<StatsFilters>>
}) {
  const accounts = useAccounts(s => s.accounts)
  const agents = useData(s => s.agents)
  const projects = useData(s => s.projects)
  const [grouping, setGrouping] = useState<TimeGrouping>('day')
  const [split, setSplit] = useState<Breakdown>('model')
  const [table, setTable] = useState<Breakdown | 'sessions'>('model')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => {
      const current = Date.now()
      setNow(previous => localDay(previous) === localDay(current) ? previous : current)
    }, 30_000)
    return () => clearInterval(timer)
  }, [])

  const stats = useMemo(() => summarizeStats(snapshot, period, filters, now, custom), [snapshot, period, filters, now, custom])
  const accountName = (id: string | null) => id === null ? 'Outside Hive' : accounts.find(a => a.id === id)?.label ?? id
  const projectName = (id: string | null) => id === null ? 'Other folders' : projects.find(p => p.id === id)?.name ?? id
  const agentName = (id: string | null) => agents.find(agent => agent.id === id)?.name ?? id ?? 'Unknown agent'
  const nameFor = (by: Breakdown, id: string | null) =>
    by === 'accountId' ? accountName(id) : by === 'projectId' ? projectName(id) : by === 'provider' ? agentName(id) : id ?? 'Unknown model'
  const { accountIds, projectIds, models } = useMemo(() => {
    const accountIds = new Set<string | null>([null, ...accounts.map(a => a.id)])
    const projectIds = new Set<string | null>([null, ...projects.map(p => p.id)])
    const models = new Set<string>()
    for (const rows of [snapshot.spend, snapshot.sessions, snapshot.activity, snapshot.pullRequests])
      for (const row of rows) {
        accountIds.add(row.accountId)
        projectIds.add(row.projectId)
      }
    for (const rows of [snapshot.spend, snapshot.sessions])
      for (const row of rows) models.add(row.model)
    return { accountIds, projectIds, models }
  }, [accounts, projects, snapshot])

  const { spend, total, activity, pullRequests, sessions, unpriced } = stats
  const chartPeriods = useMemo(() => spend.length ? timeSpend(spend, stats.range, grouping, split, unpriced) : [],
    [spend, stats.range, grouping, split, unpriced])
  const groupingLabel = groupings.find(option => option.value === grouping)!.label
  const hasActivity = activity && (activity.agentsStarted > 0 || activity.workMs > 0)
  const empty = !spend.length && !sessions.length && !hasActivity && !pullRequests?.length
  const selectedAgent = filters.provider
  const activityOnly = selectedAgent !== undefined && !snapshot.measured.includes(selectedAgent)
  const chartMetric = total.cost > 0 ? 'cost' : 'tokens'
  const intensity = useMemo(() => dailyIntensity(stats, snapshot.since), [stats, snapshot.since])
  const comparisons = useMemo(() => agentUsage(snapshot, agents.map(agent => agent.id), period, filters, now, custom),
    [snapshot, agents, period, filters, now, custom])
  return (
    <>
      {stats.range && <>
        <dl className="stats-metrics activity">
          <Metric icon="shell" label="Agents started">{activity ? shortNumber(activity.agentsStarted) : '—'}</Metric>
          <Metric icon="clock" label="Time agents worked">{activity ? duration(activity.workMs) : '—'}</Metric>
          <Metric icon="branch" label="Pull requests">{pullRequests ? shortNumber(pullRequests.length) : '—'}</Metric>
        </dl>
        {snapshot.since !== null && <p className="stats-caption">Tracking since {formatBucket(localDay(snapshot.since), 'day')}</p>}
        <dl className="stats-metrics usage">
          <Metric icon="stats" label="Total tokens">{activityOnly ? '—' : shortNumber(tokenTotal(total))}</Metric>
          <Metric icon="activity" label="Estimated cost">{activityOnly ? '—' : <Price row={total} />}</Metric>
          <Metric icon="clock" label="Active days">{activityOnly ? '—' : intensity.activeDays}</Metric>
          <Metric icon="files" label="Cache share">{activityOnly ? '—' : formatShare(cacheShare(total))}</Metric>
        </dl>
        <p className="stats-caption">USD at API prices. Actual bills may differ.</p>
        {filters.model !== undefined && <p className="stats-caption">Activity and pull requests are unavailable by model.</p>}
        <div className="stats-wide">
          <Intensity intensity={intensity} />
          <TokenMix total={total} />
        </div>
        <div className="stats-wide">
          {comparisons.map(agent => {
            const measured = snapshot.measured.includes(agent.id)
            return <button key={agent.id} className="connections stats-agent" aria-pressed={selectedAgent === agent.id}
              onClick={() => setFilters(current => ({ ...current, provider: current.provider === agent.id ? undefined : agent.id }))}>
              <span className="stats-agent-name"><AgentMark agent={agent.id} size={18} /><strong>{agentName(agent.id)}</strong></span>
              {measured ? <>
                <span className="stats-caption">{agent.model ?? 'No model usage'}</span>
                <span className="stats-agent-values"><strong>{shortNumber(tokenTotal(agent.total))} tokens</strong><span>{agent.sessions.length} sessions</span><span><Price row={agent.total} /></span></span>
                <span className="stats-share"><span style={{ width: agent.share * 100 + '%' }} /></span>
                <small>{formatShare(agent.share)} of tokens</small>
              </> : <>
                <span className="stats-caption">Records no tokens</span>
                <span className="stats-agent-values"><strong>{agent.activity ? agent.activity.agentsStarted : '—'} started</strong><span>{agent.activity ? duration(agent.activity.workMs) : '—'} worked</span><span>{agent.pullRequests?.length ?? '—'} PRs</span></span>
              </>}
            </button>
          })}
        </div>
      </>}
      <div className="stats-filters stats-main-filters">
        <Choice label="Period" value={period} options={periods} onChange={value => {
          const today = localDay(Date.now())
          useStats.setState({ period: value as Period, custom: value === 'custom' && !custom ? { from: today, to: today } : custom ?? null })
        }} />
        {period === 'custom' && custom && <div className="stats-filters stats-range">
          <label>From <input type="date" value={custom.from} onChange={event => useStats.setState({ custom: { ...custom, from: event.currentTarget.value } })} /></label>
          <label>To <input type="date" value={custom.to} onChange={event => useStats.setState({ custom: { ...custom, to: event.currentTarget.value } })} /></label>
        </div>}
        {hasOpenBotStats(snapshot) && <Choice label="Source" value={filters.source ?? 'all'} options={[
          { value: 'all', label: 'All' }, { value: 'hive', label: 'Hive and others' }, { value: 'openbot', label: 'OpenBot' }
        ]} onChange={value => setFilters(current => ({ ...current, source: value === 'openbot' || value === 'hive' ? value : undefined }))} />}
        <Choice label="Agent" value={filters.provider ?? 'all'} options={[
          { value: 'all', label: 'All agents' },
          ...agents.map(({ id, name }) => ({ value: id, label: name, icon: <AgentMark agent={id} size={14} /> }))
        ]} onChange={value => setFilters(current => ({ ...current, provider: agents.find(agent => agent.id === value)?.id }))} />
        <Choice label="Account" value={filterValue(filters.accountId)} options={filterOptions(filters.accountId === undefined ? accountIds : [...accountIds, filters.accountId], accountName, 'All accounts')}
          onChange={value => setFilters(current => ({ ...current, accountId: filterId(value) }))} />
        <Choice label="Project" value={filterValue(filters.projectId)} options={filterOptions(filters.projectId === undefined ? projectIds : [...projectIds, filters.projectId], projectName, 'All projects')}
          onChange={value => setFilters(current => ({ ...current, projectId: filterId(value) }))} />
        <Choice label="Model" value={filterValue(filters.model)}
          options={filterOptions(filters.model === undefined ? models : [...models, filters.model], id => id ?? '', 'All models')}
          onChange={value => setFilters(current => ({ ...current, model: filterId(value) ?? undefined }))} />
      </div>
      {!stats.range ? <p className="view-note stats-empty">Enter a start and end date in order.</p> : <>
        {empty ? <p className="view-note stats-empty">No activity for this period and filters.</p> : (
          <>
            {!activityOnly && <>
              <section aria-labelledby="stats-chart-heading">
                <div className="stats-section-head">
                  <h2 id="stats-chart-heading">{chartMetric === 'cost' ? 'Cost' : 'Tokens'} per {grouping}</h2>
                  <div className="stats-filters">
                    <Choice label="Group by time" value={grouping} options={groupings} onChange={value => setGrouping(value as TimeGrouping)} />
                    <Choice label="Chart split" value={split} options={breakdowns} onChange={value => setSplit(value as Breakdown)} />
                  </div>
                </div>
                {spend.length ? <StatsChart periods={chartPeriods} grouping={grouping} metric={chartMetric} label={id => nameFor(split, id)} />
                  : <p className="view-note">No token usage in this period.</p>}
              </section>
              <section aria-labelledby="stats-time">
                <div className="stats-section-head"><h2 id="stats-time">Usage by {grouping}</h2></div>
                <UsageTable key={grouping} label={grouping === 'week' ? 'Week of' : groupingLabel} total={total}
                  rows={chartPeriods.map(({ day, total }) => ({ ...total, key: day, name: formatBucket(day, grouping) })).reverse()} />
              </section>
              <section aria-labelledby="stats-usage">
                <div className="stats-section-head">
                  <h2 id="stats-usage">Token usage</h2>
                  <Choice label="Usage table" value={table} options={[...breakdowns, { value: 'sessions', label: 'Sessions' }]}
                    onChange={value => setTable(value as typeof table)} />
                </div>
                <UsageTable key={table} label={table === 'sessions' ? 'Project or folder' : tableLabels[table]}
                  sessions={table === 'sessions'}
                  rows={table === 'sessions' ? sessions.map(row => ({
                    ...row,
                    key: JSON.stringify([row.provider, row.id]),
                    name: row.projectId !== null ? projectName(row.projectId) : row.folder || 'Unknown folder',
                    detail: row.branch,
                    priced: row.cost > 0 || !unpriced.has(row.model),
                    unpriced: unpriced.has(row.model)
                  })) : Array.from(groupSpend(spend, table, unpriced), ([id, group]) => ({
                    ...group, key: filterValue(id), name: nameFor(table, id),
                    agent: table === 'provider' ? id as AgentId : undefined
                  }))} />
              </section>
            </>}
            {pullRequests && <section aria-labelledby="stats-prs">
              <div className="stats-section-head"><h2 id="stats-prs">Pull requests</h2></div>
              {pullRequests.length ? <ul className="connections stats-prs">
                {pullRequests.map(row => (
                  <li key={row.url}>
                    <button className="connection" title={row.url} onClick={() => run(hive.system.openExternal(row.url))}>
                      <AgentMark agent={row.provider} size={15} />
                      <span><strong>{row.url.replace(/^https?:\/\//, '')}</strong><small>{projectName(row.projectId)}</small></span>
                      <time dateTime={new Date(row.at).toISOString()}>{when(row.at)}</time>
                      <Icon name="link" size={14} />
                    </button>
                  </li>
                ))}
              </ul> : <p className="view-note">No pull requests in this period.</p>}
            </section>}
          </>
        )}
      </>}
    </>
  )
}

function Metric({ label, icon, children }: { label: string; icon: SymbolName; children: ReactNode }) {
  return <div className="connections stats-card"><dt><Icon name={icon} size={17} /><span>{label}</span></dt><dd>{children}</dd></div>
}

function Intensity({ intensity }: { intensity: ReturnType<typeof dailyIntensity> }) {
  const [active, setActive] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const day = intensity.days.find(day => day.day === (active ?? focused)) ?? intensity.best
  return <section className="connections stats-card">
    <h2>Daily intensity</h2>
    <p className="stats-caption">{intensity.best ? 'Best day · ' + formatBucket(intensity.best.day, 'day') : 'No token usage'}</p>
    <div className="stats-intensity" onPointerLeave={() => setActive(null)}>
      {intensity.days.map(day => <button key={day.day} data-level={day.level}
        onPointerEnter={() => setActive(day.day)} onFocus={() => setFocused(day.day)} onBlur={() => setFocused(null)}
        aria-label={intensityDayLabel(day)}
        title={intensityDayLabel(day)} />)}
    </div>
    {day && <div className="stats-caption">{formatBucket(day.day, 'day')} · {shortNumber(tokenTotal(day.total))} tokens · <Price row={day.total} /></div>}
  </section>
}

function intensityDayLabel(day: ReturnType<typeof dailyIntensity>['days'][number]) {
  const cost = day.total.unpriced && !day.total.priced ? 'no price'
    : shortCost(day.total.cost) + (day.total.unpriced ? ' partial' : '')
  return formatBucket(day.day, 'day') + ' · ' + tokenTotal(day.total).toLocaleString('en-US') + ' tokens · ' + cost
}

const mixColors = ['--accent-ink', '--syn-keyword', '--green', '--amber']
function TokenMix({ total }: { total: SpendTotal }) {
  const tokens = tokenTotal(total)
  const categories = tokenColumns.filter(column => column.key !== 'total').map((column, index) => ({
    ...column, value: total[column.key as keyof TokenCounts], color: 'var(' + mixColors[index] + ')'
  }))
  return <section className="connections stats-card">
    <h2>Token mix</h2>
    <div className="stats-mix-bar" aria-hidden="true">{categories.map(({ key, value, color }) =>
      <span key={key} style={{ width: (tokens ? value / tokens * 100 : 0) + '%', background: color }} />)}</div>
    <div className="stats-mix-legend">{categories.map(({ key, label, value, color }) =>
      <div key={key}><i style={{ background: color }} /><span>{label}</span><strong>{value.toLocaleString('en-US')}</strong></div>)}</div>
  </section>
}

function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000)
  if (!minutes) return ms ? '<1m' : '0m'
  const hours = Math.floor(minutes / 60)
  return hours ? hours + 'h ' + minutes % 60 + 'm' : minutes + 'm'
}

const dateTime = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const when = (at: number) => at > 0 ? dateTime.format(at) : 'Unknown'

function Price({ row }: { row: SpendTotal }) {
  if (row.unpriced && !row.priced) return <span className="stats-unpriced">no price</span>
  return <>{shortCost(row.cost)}{row.unpriced && <small className="stats-unpriced" title="Includes usage with no price"> partial</small>}</>
}

const tokenColumns: { key: keyof TokenCounts | 'total'; label: string }[] = [
  { key: 'input', label: 'Input' }, { key: 'output', label: 'Output' },
  { key: 'cacheRead', label: 'Cache read' }, { key: 'cacheWrite', label: 'Cache write' }, { key: 'total', label: 'Total' }
]
type UsageRow = SpendTotal & {
  key: string
  name: string
  detail?: string | null
  agent?: AgentId
  provider?: AgentId
  folder?: string
  model?: string
  end?: number
}

function UsageTable({ label, rows, sessions, total }: { label: string; rows: UsageRow[]; sessions?: boolean; total?: SpendTotal }) {
  const [ascending, setAscending] = useState<boolean | null>(total ? null : false)
  if (!rows.length) return <p className="view-note">{sessions ? 'No sessions in this period.' : 'No token usage in this period.'}</p>
  const sorted = ascending === null ? rows : [...rows].sort((a, b) =>
    Number(b.priced) - Number(a.priced) || (ascending ? a.cost - b.cost : b.cost - a.cost)
  )
  return (
    <ScrollArea horizontal className="connections stats-table-scroll">
      <table className={sessions ? 'stats-table sessions' : 'stats-table'} aria-label={sessions ? 'Session usage' : 'Usage by ' + label.toLowerCase()}>
        <thead><tr>
          <th scope="col">{label}</th>
          {sessions && <th scope="col">Model / Last active</th>}
          {tokenColumns.map(column => <th key={column.key} scope="col">{column.label}</th>)}
          <th scope="col" aria-sort={ascending === null ? undefined : ascending ? 'ascending' : 'descending'}>
            <button onClick={() => setAscending(ascending === null ? false : !ascending)}>Cost {ascending !== null && <Icon name={ascending ? 'up' : 'down'} size={12} />}</button>
          </th>
        </tr></thead>
        <tbody>{sorted.map(row => (
          <tr key={row.key}>
            <th scope="row" title={row.folder || row.name}>{row.agent ? <span className="stats-session-model"><AgentMark agent={row.agent} size={13} />{row.name}</span> : row.name}{row.detail && <small>{row.detail}</small>}</th>
            {sessions && <td>
              <span className="stats-session-model">{row.provider && <AgentMark agent={row.provider} size={13} />}{row.model}</span>
              <small>{when(row.end ?? 0)}</small>
            </td>}
            <UsageValues row={row} />
          </tr>
        ))}</tbody>
        {total && <tfoot><tr><th scope="row">Total</th><UsageValues row={total} /></tr></tfoot>}
      </table>
    </ScrollArea>
  )
}

function UsageValues({ row }: { row: SpendTotal }) {
  return <>
    {tokenColumns.map(column => {
      const value = column.key === 'total' ? tokenTotal(row) : row[column.key]
      return <td key={column.key} title={value.toLocaleString('en-US')}>{shortNumber(value)}</td>
    })}
    <td><Price row={row} /></td>
  </>
}
