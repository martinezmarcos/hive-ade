import { useMemo, useState } from 'react'
import { shortCost, shortNumber, tokenTotal, type SpendTotal, type TimeGrouping, type timeSpend } from '../state/stats'
import { ScrollArea } from './ScrollArea'

// Keep the theme-adjusted accent and the other blue apart.
const colors = ['--accent-ink', '--green', '--amber', '--syn-keyword', '--red', '--syn-property', '--syn-function']
const shortDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' })
const fullDate = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long', day: 'numeric' })
const dateOf = (day: string) => new Date(day + 'T00:00:00')
const shortMonth = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' })
const fullMonth = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' })

export function formatBucket(day: string, grouping: TimeGrouping, compact = false) {
  const date = dateOf(day)
  if (grouping === 'month') return (compact ? shortMonth : fullMonth).format(date)
  return (compact ? shortDate : fullDate).format(date)
}

function costText(row: SpendTotal) {
  if (row.unpriced && !row.priced) return 'no price'
  return shortCost(row.cost) + (row.unpriced ? ' partial' : '')
}

function axisMax(cost: number) {
  if (!cost) return 0
  const unit = 10 ** Math.floor(Math.log10(cost))
  return ([1, 2, 5, 10].find(step => cost <= step * unit) ?? 10) * unit
}

export function StatsChart({ periods, grouping, metric, label }: {
  periods: ReturnType<typeof timeSpend>
  grouping: TimeGrouping
  metric: 'cost' | 'tokens'
  label: (id: string | null) => string
}) {
  const [active, setActive] = useState<string | null>(null)
  const series = useMemo(() => Array.from(new Set(periods.flatMap(point => [...point.groups.keys()])))
    .sort((a, b) => (a ?? '').localeCompare(b ?? ''))
    .map((id, index) => ({ id, color: 'var(' + colors[index % colors.length] + ')' })), [periods])
  const day = periods.find(point => point.day === active) ?? periods.findLast(point => point.groups.size > 0)
  const valueOf = (row: SpendTotal) => metric === 'cost' ? row.cost : tokenTotal(row)
  const formatScale = metric === 'cost' ? shortCost : shortNumber
  const formatDate = (day: string) => (grouping === 'week' ? 'Week of ' : '') + formatBucket(day, grouping)
  const top = axisMax(periods.reduce((max, point) => Math.max(max, valueOf(point.total)), 0))
  const first = periods[0]
  const last = periods.at(-1)
  if (!first || !last || !day) return null
  return (
    <div className="connections stats-chart">
      <div className="stats-chart-grid">
        <div className="stats-scale" aria-hidden="true">
          <span>{top > 0 && formatScale(top)}</span>
          <span>{top > 0 && formatScale(top / 2)}</span>
          <span>{formatScale(0)}</span>
        </div>
        <ScrollArea horizontal className="stats-chart-scroll">
          <div style={{ minWidth: periods.length * 8 }}>
            <div className="stats-plot" onPointerLeave={() => setActive(null)}>
              {periods.map(point => (
                <button key={point.day} className="stats-day" type="button" data-active={point.day === day.day}
                  aria-label={formatDate(point.day) + ', ' + costText(point.total) + ', ' + shortNumber(tokenTotal(point.total)) + ' tokens'}
                  onPointerEnter={() => setActive(point.day)} onFocus={() => setActive(point.day)} onClick={() => setActive(point.day)}>
                  {top > 0 && series.map(({ id, color }) => {
                    const group = point.groups.get(id)
                    return group && valueOf(group) > 0
                      ? <span key={JSON.stringify(id)} style={{ height: (valueOf(group) / top * 100) + '%', background: color }} />
                      : null
                  })}
                </button>
              ))}
            </div>
            <div className="stats-dates" aria-hidden="true">
              <span>{formatBucket(first.day, grouping, true)}</span>
              {periods.length > 6 && <span>{formatBucket(periods[Math.floor(periods.length / 2)]!.day, grouping, true)}</span>}
              {first !== last && <span>{formatBucket(last.day, grouping, true)}</span>}
            </div>
          </div>
        </ScrollArea>
      </div>
      <div className="stats-day-detail">
        <div>
          <time dateTime={day.day}>{formatDate(day.day)}</time>
          <strong>{costText(day.total)}</strong>
          <span>{shortNumber(tokenTotal(day.total))} tokens</span>
        </div>
        <ul className="stats-series">
          {series.map(({ id, color }) => {
            const group = day.groups.get(id)
            return <li key={JSON.stringify(id)}>
              <i style={{ background: color }} />
              <span>{label(id)}</span>
              {group && <strong>{costText(group)} <span>{shortNumber(tokenTotal(group))} tokens</span></strong>}
            </li>
          })}
        </ul>
      </div>
    </div>
  )
}
