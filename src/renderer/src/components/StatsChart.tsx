import { useMemo, useState } from 'react'
import type { SpendRow } from '@shared/contract'
import { dailySpend, groupSpend, shortCost, shortNumber, type Breakdown, type periodRange } from '../state/stats'
import { ScrollArea } from './ScrollArea'

const colors = ['--accent-ink', '--green', '--amber', '--syn-keyword', '--syn-function', '--red', '--syn-property']
const shortDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' })
const fullDate = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long', day: 'numeric' })
const dateOf = (day: string) => new Date(day + 'T00:00:00')
const dayCost = (day: ReturnType<typeof dailySpend>[number]) =>
  day.groups.size && !Array.from(day.groups.values()).some(group => group.priced) ? 'no price' : shortCost(day.cost)

function axisMax(cost: number) {
  if (!cost) return 0
  const unit = 10 ** Math.floor(Math.log10(cost))
  return ([1, 2, 5, 10].find(step => cost <= step * unit) ?? 10) * unit
}

export function CostChart({ spend, range, by, unpriced, label }: {
  spend: SpendRow[]
  range: ReturnType<typeof periodRange>
  by: Breakdown
  unpriced: ReadonlySet<string>
  label: (id: string | null) => string
}) {
  const [active, setActive] = useState<string | null>(null)
  const days = useMemo(() => dailySpend(spend, range, by, unpriced), [spend, range, by, unpriced])
  const series = useMemo(() => Array.from(groupSpend(spend, by, unpriced))
    .sort(([a], [b]) => (a ?? '').localeCompare(b ?? ''))
    .map(([id], index) => ({ id, color: 'var(' + colors[index % colors.length] + ')' })), [spend, by, unpriced])
  const day = days.find(point => point.day === active) ?? days.findLast(point => point.groups.size > 0)
  const top = axisMax(days.reduce((max, point) => Math.max(max, point.cost), 0))
  const first = days[0]
  const last = days.at(-1)
  if (!first || !last || !day) return null
  return (
    <div className="connections stats-chart">
      <div className="stats-chart-grid">
        <div className="stats-scale" aria-hidden="true">
          <span>{top > 0 && shortCost(top)}</span>
          <span>{top > 0 && shortCost(top / 2)}</span>
          <span>{shortCost(0)}</span>
        </div>
        <ScrollArea horizontal className="stats-chart-scroll">
          <div style={{ minWidth: days.length * 8 }}>
            <div className="stats-plot" onPointerLeave={() => setActive(null)}>
              {days.map(point => (
                <button key={point.day} className="stats-day" type="button" data-active={point.day === day.day}
                  aria-label={fullDate.format(dateOf(point.day)) + ', ' + dayCost(point) + ', ' + shortNumber(point.tokens) + ' tokens'}
                  onPointerEnter={() => setActive(point.day)} onFocus={() => setActive(point.day)} onClick={() => setActive(point.day)}>
                  {top > 0 && series.map(({ id, color }) => {
                    const group = point.groups.get(id)
                    return group && group.cost > 0
                      ? <span key={JSON.stringify(id)} style={{ height: (group.cost / top * 100) + '%', background: color }} />
                      : null
                  })}
                </button>
              ))}
            </div>
            <div className="stats-dates" aria-hidden="true">
              <span>{shortDate.format(dateOf(first.day))}</span>
              {days.length > 6 && <span>{shortDate.format(dateOf(days[Math.floor(days.length / 2)]!.day))}</span>}
              {first !== last && <span>{shortDate.format(dateOf(last.day))}</span>}
            </div>
          </div>
        </ScrollArea>
      </div>
      <div className="stats-day-detail">
        <div>
          <time dateTime={day.day}>{fullDate.format(dateOf(day.day))}</time>
          <strong>{dayCost(day)}</strong>
          <span>{shortNumber(day.tokens)} tokens</span>
        </div>
        <ul className="stats-series">
          {series.map(({ id, color }) => {
            const group = day.groups.get(id)
            return <li key={JSON.stringify(id)}>
              <i style={{ background: color }} />
              <span>{label(id)}</span>
              {group && <strong>{group.priced ? shortCost(group.cost) : 'no price'}{group.priced && group.unpriced && ' partial'}</strong>}
            </li>
          })}
        </ul>
      </div>
    </div>
  )
}
