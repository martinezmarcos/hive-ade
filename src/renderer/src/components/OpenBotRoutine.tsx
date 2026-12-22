import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { OpenBotAgent, OpenBotRoutine, OpenBotRun, OpenBotState } from '@shared/contract'
import { hive } from '../api'
import { canRunRoutine, runLabel } from '../state/openbotChat'
import { nextRoutineRun, routineTimezone } from '../state/openbotRules'
import { OpenBotGuide } from './OpenBotGuide'
import { StateIcon } from './FlowActivity'
import { when } from '../state/time'

export const RoutineRun = memo(function RoutineRun({ run }: { run: OpenBotRun }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (run.status !== 'running') return
    setNow(Date.now())
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 1000)
    return () => clearInterval(timer)
  }, [run.status])
  const tone = ({ running: 'working', succeeded: 'done', failed: 'failed', 'needs-attention': 'needs-input' } as Record<string, string>)[run.status] ?? 'idle'
  return <span className={'openbot-run flow-tone ' + tone}>
    <StateIcon state={tone}/><span>{runLabel(run, now)}{run.error && <> · {run.error}</>}</span>
  </span>
})

export function RoutineActions({ routine, agent, status }: { routine: OpenBotRoutine; agent?: OpenBotAgent; status: OpenBotState['status'] }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState<'run' | 'active' | null>(null)
  const [error, setError] = useState('')
  const locked = useRef(false)
  const runButton = useRef<HTMLButtonElement>(null)
  const activeButton = useRef<HTMLButtonElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  const reachable = !!agent?.reachable
  const canRun = canRunRoutine(routine, reachable)
  function closeConfirmation() {
    restoreFocus.current = !!controls.current?.contains(document.activeElement)
    setConfirm(false)
  }
  useEffect(() => { if (!canRun && confirm && !busy) closeConfirmation() }, [canRun, confirm, busy])
  useLayoutEffect(() => {
    if (!confirm && restoreFocus.current) {
      restoreFocus.current = false
      if (document.activeElement === document.body || controls.current?.contains(document.activeElement)) {
        const target = runButton.current?.disabled ? activeButton.current : runButton.current
        target?.focus({ preventScroll: true })
      }
    }
  }, [confirm, busy])
  async function act(action: 'run' | 'active') {
    if (locked.current || !reachable || (action === 'run' && !canRun)) return
    locked.current = true
    setBusy(action)
    setError('')
    try {
      if (action === 'run') await hive.openbot.runRoutine(routine.agentId, routine.id)
      else await hive.openbot.setRoutineActive(routine.agentId, routine.id, !routine.active)
    } catch (reason) {
      setError((reason as Error).message ?? String(reason))
    } finally {
      locked.current = false
      setBusy(null)
      if (action === 'run') closeConfirmation()
    }
  }
  return <div ref={controls} className="openbot-routine-controls">
    {reachable ? <div className="openbot-routine-buttons">
      {confirm ? <>
        <span>Run it now?</span>
        <button type="button" className="flow-button flow-primary" aria-disabled={!!busy || !canRun} autoFocus onClick={() => void act('run')}>Run</button>
        <button type="button" className="flow-button" disabled={!!busy} onClick={closeConfirmation}>Cancel</button>
      </> : <button ref={runButton} type="button" className="flow-button" disabled={!!busy || !canRun} onClick={() => setConfirm(true)}>Run now</button>}
      <button ref={activeButton} type="button" className="flow-button" disabled={!!busy} onClick={() => void act('active')}>{routine.active ? 'Pause' : 'Resume'}</button>
    </div> : <details className="openbot-routine-guide"><summary>{status === 'closed' ? 'Open OpenBot to manage routines' : 'Enable Local scripts to manage routines'}</summary><OpenBotGuide status={status} agent={agent}/></details>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>
}

export function RoutineSchedule({ routine, now }: { routine: OpenBotRoutine; now: number }) {
  const next = nextRoutineRun(routine, now)
  const zone = routineTimezone(routine.timezone, Intl.DateTimeFormat().resolvedOptions().timeZone)
  return <>
    <small>{routine.schedule}{zone ? ' · ' + zone : ''}</small>
    <small>{next.label}{next.at !== null ? ' · ' + when(next.at) : ''}</small>
    {routine.lastRun ? <small>Last run · {when(routine.lastRun.endedAt ?? routine.lastRun.startedAt)} <RoutineRun run={routine.lastRun}/></small> : <small>No runs yet</small>}
  </>
}
