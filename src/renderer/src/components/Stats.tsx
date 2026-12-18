import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import type { AgentId, StatsState, TokenCounts } from '@shared/contract'
import { hive } from '../api'
import { useAccounts } from '../state/accounts'
import { run, useData } from '../state/data'
import { watchSnapshot, type LoadFailure } from '../state/snapshot'
import {
  groupSpend, localDay, shortCost, shortNumber, summarizeStats, tokenTotal,
  type Breakdown, type Period, type SpendTotal, type StatsFilters
} from '../state/stats'
import { AgentMark } from './AgentMark'
import { Choice } from './Choice'
import { Icon, Tool } from './Icons'
import { LoadNote } from './LoadNote'
import { ScrollArea } from './ScrollArea'
import { CostChart } from './StatsChart'

const periods: { value: Period; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: '7 days' },
  { value: 'monthRolling', label: '30 days' },
  { value: 'month', label: 'This month' },
  { value: 'all', label: 'All time' }
]
const breakdowns: { value: Breakdown; label: string }[] = [
  { value: 'model', label: 'By model' },
  { value: 'accountId', label: 'By account' },
  { value: 'projectId', label: 'By project' }
]
const providers = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode' } satisfies Record<AgentId, string>
const useStats = create<{
  snapshot: StatsState | null
  failure: LoadFailure | null
  period: Period
}>(() => ({ snapshot: null, failure: null, period: 'week' }))

const connectStats = () => watchSnapshot(
  receive => hive.on('stats.changed', receive),
  () => hive.stats.get(),
  snapshot => useStats.setState({ snapshot, failure: null }),
  failure => useStats.setState({ failure })
)

export function Stats() {
  const { snapshot, failure, period } = useStats()
  useEffect(connectStats, [])
  const scanning = snapshot?.status === 'scanning'
  return (
    <main className="view stats" aria-label="Stats">
      <header className="view-head">
        <h1>Stats</h1>
        <Choice label="Period" value={period} options={periods} onChange={value => useStats.setState({ period: value as Period })} />
        <span className="spacer" />
        {scanning && (
          <span className="stats-scanning" role="status">
            Scanning logs{snapshot.progress !== null && ' · ' + Math.round(snapshot.progress * 100) + '%'}
          </span>
        )}
        <Tool icon="refresh" title="Refresh stats" disabled={!snapshot || scanning} onClick={() => run(hive.stats.refresh())} />
      </header>
      <ScrollArea className="view-scroll">
        <div className="view-column">
          {failure && <LoadNote failure={failure} />}
          {snapshot ? <Report snapshot={snapshot} period={period} /> : !failure && <LoadNote loading="Loading stats…" />}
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

function Report({ snapshot, period }: { snapshot: StatsState; period: Period }) {
  const accounts = useAccounts(s => s.accounts)
  const projects = useData(s => s.projects)
  const [filters, setFilters] = useState<StatsFilters>({})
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

  const stats = useMemo(() => summarizeStats(snapshot, period, filters, now), [snapshot, period, filters, now])
  const accountName = (id: string | null) => id === null ? 'Outside Hive' : accounts.find(a => a.id === id)?.label ?? id
  const projectName = (id: string | null) => id === null ? 'Other folders' : projects.find(p => p.id === id)?.name ?? id
  const nameFor = (by: Breakdown, id: string | null) =>
    by === 'accountId' ? accountName(id) : by === 'projectId' ? projectName(id) : id ?? 'Unknown model'
  const accountIds = [
    null, ...accounts.filter(account => account.provider !== 'antigravity').map(a => a.id),
    ...[snapshot.spend, snapshot.sessions, snapshot.activity, snapshot.pullRequests].flatMap(rows => rows.map(row => row.accountId))
  ]
  const projectIds = [
    null, ...projects.map(p => p.id),
    ...[snapshot.spend, snapshot.sessions, snapshot.activity, snapshot.pullRequests].flatMap(rows => rows.map(row => row.projectId))
  ]
  if (filters.accountId !== undefined) accountIds.push(filters.accountId)
  if (filters.projectId !== undefined) projectIds.push(filters.projectId)

  const { spend, total, activity, pullRequests, sessions, unpriced } = stats
  const hasActivity = activity.agentsStarted > 0 || activity.workMs > 0
  const empty = !spend.length && !sessions.length && !hasActivity && !pullRequests.length
  return (
    <>
      <div className="stats-filters">
        <Choice label="Account" value={filterValue(filters.accountId)} options={filterOptions(accountIds, accountName, 'All accounts')}
          onChange={value => setFilters(current => ({ ...current, accountId: filterId(value) }))} />
        <Choice label="Project" value={filterValue(filters.projectId)} options={filterOptions(projectIds, projectName, 'All projects')}
          onChange={value => setFilters(current => ({ ...current, projectId: filterId(value) }))} />
        <Choice label="Provider" value={filters.provider ?? 'all'} options={[
          { value: 'all', label: 'All providers' },
          ...Object.entries(providers).map(([value, label]) => ({ value, label, icon: <AgentMark agent={value as keyof typeof providers} size={14} /> }))
        ]} onChange={value => setFilters(current => ({ ...current, provider: value === 'all' ? undefined : value as keyof typeof providers }))} />
      </div>
      <dl className="stats-metrics">
        <Metric label="Estimated cost"><Price row={total} /></Metric>
        <Metric label="Tokens">{shortNumber(tokenTotal(total))}</Metric>
        <Metric label="Agents started">{shortNumber(activity.agentsStarted)}</Metric>
        <Metric label="Time working">{duration(activity.workMs)}</Metric>
        <Metric label="Pull requests">{shortNumber(pullRequests.length)}</Metric>
      </dl>
      <p className="stats-caption">USD at API prices. Actual bills may differ.</p>

      {empty ? <p className="view-note stats-empty">No activity for this period and filters.</p> : (
        <>
          <section aria-labelledby="stats-daily">
            <div className="stats-section-head">
              <h2 id="stats-daily">Cost per day</h2>
              <Choice label="Split cost" value={split} options={breakdowns} onChange={value => setSplit(value as Breakdown)} />
            </div>
            {spend.length ? <CostChart spend={spend} range={stats.range} by={split} unpriced={unpriced} label={id => nameFor(split, id)} />
              : <p className="view-note">No token usage in this period.</p>}
          </section>
          <section aria-labelledby="stats-usage">
            <div className="stats-section-head">
              <h2 id="stats-usage">Token usage</h2>
              <Choice label="Usage table" value={table} options={[...breakdowns, { value: 'sessions', label: 'Sessions' }]}
                onChange={value => setTable(value as typeof table)} />
            </div>
            <UsageTable key={table} label={table === 'sessions' ? 'Project or folder' : { model: 'Model', accountId: 'Account', projectId: 'Project' }[table]}
              sessions={table === 'sessions'}
              rows={table === 'sessions' ? sessions.map(row => ({
                ...row,
                key: JSON.stringify([row.provider, row.id]),
                name: row.projectId !== null ? projectName(row.projectId) : row.folder || 'Unknown folder',
                detail: row.branch,
                priced: row.cost > 0 || !unpriced.has(row.model),
                unpriced: unpriced.has(row.model)
              })) : Array.from(groupSpend(spend, table, unpriced), ([id, group]) => ({
                ...group, key: filterValue(id), name: nameFor(table, id)
              }))} />
          </section>
          <section aria-labelledby="stats-prs">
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
          </section>
        </>
      )}
    </>
  )
}

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>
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
  provider?: keyof typeof providers
  folder?: string
  model?: string
  end?: number
}

function UsageTable({ label, rows, sessions }: { label: string; rows: UsageRow[]; sessions: boolean }) {
  const [ascending, setAscending] = useState(false)
  if (!rows.length) return <p className="view-note">{sessions ? 'No recent sessions in this period.' : 'No token usage in this period.'}</p>
  const sorted = [...rows].sort((a, b) =>
    Number(b.priced) - Number(a.priced) || (ascending ? a.cost - b.cost : b.cost - a.cost)
  )
  return (
    <ScrollArea horizontal className="connections stats-table-scroll">
      <table className={sessions ? 'stats-table sessions' : 'stats-table'} aria-label={sessions ? 'Session usage' : 'Usage by ' + label.toLowerCase()}>
        <thead><tr>
          <th scope="col">{label}</th>
          {sessions && <th scope="col">Model / Last active</th>}
          {tokenColumns.map(column => <th key={column.key} scope="col">{column.label}</th>)}
          <th scope="col" aria-sort={ascending ? 'ascending' : 'descending'}>
            <button onClick={() => setAscending(!ascending)}>Cost <Icon name={ascending ? 'up' : 'down'} size={12} /></button>
          </th>
        </tr></thead>
        <tbody>{sorted.map(row => (
          <tr key={row.key}>
            <th scope="row" title={row.folder || row.name}>{row.name}{row.detail && <small>{row.detail}</small>}</th>
            {sessions && <td>
              <span className="stats-session-model">{row.provider && <AgentMark agent={row.provider} size={13} />}{row.model}</span>
              <small>{when(row.end ?? 0)}</small>
            </td>}
            {tokenColumns.map(column => {
              const value = column.key === 'total' ? tokenTotal(row) : row[column.key]
              return <td key={column.key} title={value.toLocaleString('en-US')}>{shortNumber(value)}</td>
            })}
            <td><Price row={row} /></td>
          </tr>
        ))}</tbody>
      </table>
    </ScrollArea>
  )
}
