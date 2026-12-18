import { useEffect, useRef, useState } from 'react'
import type { AgentActivity, AgentStep, StepLine } from '@shared/contract'
import { hive } from '../api'
import { run } from '../state/data'
import { showSession } from '../state/projects'
import { Icon } from './Icons'
import { FlowOutput } from './FlowOutput'
import { stepDuration } from '../state/flow'

export function StateIcon({ state }: { state: string }) {
  if (state === 'done') return <span className="flow-symbol done" aria-hidden="true"><Icon name="check" size={14}/></span>
  if (state === 'failed') return <span className="flow-symbol failed" aria-hidden="true"><Icon name="close" size={14}/></span>
  return <span className={'flow-symbol ' + state} aria-hidden="true"><i/></span>
}
export function FlowStep({ activity, step, now, openbot = false }: { activity: Pick<AgentActivity, 'id'>; step: AgentStep; now: number; openbot?: boolean }) {
  const [pin, setPin] = useState(step.status === 'working')
  const [full, setFull] = useState(false)
  const [log, setLog] = useState<StepLine[] | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const open = pin
  const running = step.status === 'working'
  useEffect(() => {
    if (!open || !full) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let reading = false
    async function load() {
      if (!live || reading || document.hidden) return
      reading = true
      try {
        const lines = await (openbot ? hive.openbot.log(activity.id, step.id) : hive.activity.log(activity.id, step.id))
        if (live) { setLog(lines); setError('') }
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e))
      } finally {
        reading = false
        if (live && running && !document.hidden) timer = setTimeout(load, 1000)
      }
    }
    function visibility() {
      clearTimeout(timer)
      if (!document.hidden) void load()
    }
    void load()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      live = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [activity.id, step.id, running, open, full, retry, openbot])
  const lines = full && log ? log : step.lines.slice(-6)
  return <li>
    <button className="flow-step" aria-expanded={open} aria-label={step.title + ', ' + step.status} onClick={() => setPin(!open)}>
      <StateIcon state={step.status}/><span title={step.title}>{step.title}</span>
      <time>{stepDuration((step.endedAt ?? now) - step.startedAt)}</time>
    </button>
    {open && <div className="flow-output">
      <FlowOutput lines={lines} running={running} full={full}/>
      {(step.more || full) && <button className="flow-button" onClick={() => {
        if (full) { setLog(null); setError('') }
        setPin(true)
        setFull(!full)
      }}>{full ? 'Show last 6 lines' : 'Full log'}</button>}
      {error && <p>{error} <button className="flow-button" onClick={() => setRetry(n => n + 1)}>Retry</button></p>}
    </div>}
  </li>
}
export function FlowQuestion({ activity }: { activity: AgentActivity }) {
  const question = activity.question!
  const section = useRef<HTMLElement>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  async function answer(index: number) {
    const body = section.current!
    const tile = body.closest('.flow-tile')
    const head = tile?.querySelector<HTMLElement>('.flow-focus-target')
    const fallback = document.querySelector<HTMLElement>('.flow-main .flow-focus-target')
    const lastOtherQuestion = tile?.classList.contains('flow-needs') && tile.querySelectorAll('.flow-need-item').length === 1
    let moved = false
    const focus = (event: FocusEvent) => {
      if (event.target instanceof Node && !body.contains(event.target) && event.target !== document.body) moved = true
    }
    document.addEventListener('focusin', focus)
    setSending(true); setError('')
    try {
      await hive.activity.answer(activity.id, question.id, index)
      const target = lastOtherQuestion || !head?.isConnected ? fallback : head
      if (!moved && target?.isConnected && (document.activeElement === document.body || body.contains(document.activeElement))) target.focus({ preventScroll: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e)); setSending(false)
    } finally {
      document.removeEventListener('focusin', focus)
    }
  }
  return <section className="flow-question" ref={section}>
    <p>{question.text}</p>
    <div className="flow-options">{question.answerable ? question.options.map((option, i) =>
      <button className={i === 0 ? "flow-button flow-primary" : "flow-button"} key={i} disabled={sending} title={option.description} onClick={() => void answer(i)}>{option.label}</button>)
      : <button className="flow-button flow-primary" onClick={() => run(showSession(activity.worktreeId, activity.terminalId))}>Answer in terminal</button>}</div>
    {error && <p>{error}</p>}
  </section>
}
