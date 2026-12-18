import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentActivity, PullsState } from '@shared/contract'
import { hive } from '../api'
import { useData, run } from '../state/data'
import { activityState, buildFlow } from '../state/flow'
import { watchSnapshot, type LoadFailure } from '../state/snapshot'
import { FlowDashboard } from './FlowDashboard'
import { useOpenBot } from '../state/openbot'

// A watch may still be reading the activity files when the view closes.
let activityLifecycle: Promise<unknown> = Promise.resolve()
function activityRequest<T>(request: () => Promise<T>): Promise<T> {
  const result = activityLifecycle.then(request)
  activityLifecycle = result.catch(() => {})
  return result
}

export function Flow() {
  const projects = useData(s => s.projects)
  const openbot = useOpenBot()
  const [activities, setActivities] = useState<AgentActivity[]>([])
  const [pulls, setPulls] = useState<PullsState | null>(null)
  const [failure, setFailure] = useState<LoadFailure | null>(null)
  const [pullsFailure, setPullsFailure] = useState<LoadFailure | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const previous = useRef<Map<string, string> | null>(null)
  const [activityReady, setActivityReady] = useState(false)
  useEffect(() => {
    const off = watchSnapshot(receive => hive.on('activity.changed', receive), () => activityRequest(() => hive.activity.watch()), value => {
      const next = new Map(value.map(a => [a.id, activityState(a)]))
      const messages: string[] = []
      for (const a of value) {
        const state = next.get(a.id)!
        const old = previous.current?.get(a.id)
        if (previous.current && old !== state && ['needs-input', 'done', 'failed'].includes(state)) {
          messages.push(a.title + (state === 'needs-input' ? ' needs your input' : state === 'done' ? ' is done' : ' failed'))
        }
      }
      previous.current = next
      if (messages.length) setAnnouncement(messages.join('. '))
      setActivities(value)
      setActivityReady(true)
      setFailure(null)
    }, setFailure)
    return () => { off(); run(activityRequest(() => hive.activity.unwatch())) }
  }, [])
  useEffect(() => {
    let live = true
    let generation = 0
    let timer: ReturnType<typeof setInterval> | undefined
    const receive = (value: PullsState) => {
      setPulls(value)
      setPullsFailure(value.error ? { message: value.error, retry: refresh } : null)
    }
    function read(request: () => Promise<PullsState>) {
      const current = ++generation
      void request().then(value => {
        if (live && current === generation) receive(value)
      }, error => {
        if (live && current === generation) setPullsFailure({ message: error instanceof Error ? error.message : String(error), retry: refresh })
      })
    }
    function refresh() { read(() => hive.pulls.refresh()) }
    function list() { read(() => hive.pulls.list()) }
    const off = hive.on('pulls.changed', value => { generation++; receive(value) })
    function visibility() {
      clearInterval(timer)
      if (!document.hidden) {
        list()
        timer = setInterval(list, 60_000)
      }
    }
    if (document.hidden) list()
    visibility()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      live = false
      off()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  const roots = useMemo(() => buildFlow(projects, activities, pulls?.pulls ?? []), [projects, activities, pulls])
  return <main className="view flow" aria-label="Flow">
    <h1 className="flow-sr">Flow</h1>
    {failure && <p className="flow-load-error">{failure.message} <button onClick={failure.retry}>Retry</button></p>}
    {pullsFailure && <p className="flow-load-error">{pullsFailure.message} <button onClick={pullsFailure.retry}>Retry</button></p>}
    {openbot.failure && <p className="flow-load-error">{openbot.failure.message} <button onClick={openbot.failure.retry}>Retry</button></p>}
    <FlowDashboard groups={roots} pulls={pulls?.pulls ?? []} activityReady={activityReady || !!failure} openbot={openbot.state} openbotReady={openbot.loaded} />
    <div className="flow-sr" role="status">{announcement}</div>
  </main>
}
