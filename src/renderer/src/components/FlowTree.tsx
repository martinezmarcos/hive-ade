import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AgentActivity, AgentStep, PullRequest, StepLine } from '@shared/contract'
import { hive } from '../api'
import { run, useData } from '../state/data'
import { activityState, fitFlowWidths, flattenFlow, layoutFlow, orderAgents, pullSubtitle, spring, subtitle, working, type Box, type FlowEntry, type FlowFilter, type FlowNode, type FlowWidth, type Spring } from '../state/flow'
import { showSession } from '../state/projects'
import { AgentMark } from './AgentMark'
import { Icon } from './Icons'
import { RepoSeal } from './RepoSeal'
import { FlowOutput } from './FlowOutput'

function StateIcon({ state }: { state: string }) {
  return <svg className="flow-state" viewBox="0 0 26 26" aria-hidden="true">
    {state === 'working' ? <><circle className="track" cx="13" cy="13" r="8.5"/><path className="spin" d="M13 4.5a8.5 8.5 0 0 1 8.5 8.5"/></>
      : state === 'done' ? <path className="flow-check" pathLength="1" d="m7.5 13.5 3.7 3.7 7.3-8"/>
      : state === 'failed' ? <path d="m8 8 10 10M18 8 8 18"/>
      : state === 'needs-input' ? <><circle className="track" cx="13" cy="13" r="8.5"/><circle cx="13" cy="13" r="4" fill="currentColor" stroke="none"/></>
      : <circle className="track" cx="13" cy="13" r="4"/>}
  </svg>
}
function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
function Step({ activity, step, active }: { activity: AgentActivity; step: AgentStep; active: boolean }) {
  const [pin, setPin] = useState(step.status === 'working')
  const [full, setFull] = useState(false)
  const [log, setLog] = useState<StepLine[] | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const open = pin
  const running = step.status === 'working'
  useEffect(() => {
    if (!active || !open || !full) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let reading = false
    async function load() {
      if (!live || reading || document.hidden) return
      reading = true
      try {
        const lines = await hive.activity.log(activity.id, step.id)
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
  }, [activity.id, step.id, running, active, open, full, retry])
  const lines = full && log ? log : step.lines.slice(-6)
  return <li>
    <button className="flow-step" aria-expanded={open} aria-label={step.title + ', ' + step.status} onClick={() => setPin(!open)}>
      <StateIcon state={step.status}/><span title={step.title}>{step.title}</span>
      <time data-start={running ? step.startedAt : undefined}>{duration((step.endedAt ?? Date.now()) - step.startedAt)}</time>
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
function PullDetails({ pull, multiple }: { pull: PullRequest; multiple: boolean }) {
  const checks = { passing: 'Passing', failing: 'Failed', running: 'Running' }
  const reviews = { approved: 'Approved', 'changes-requested': 'Changes requested', required: 'Required' }
  return <section className="flow-pull-details">
    {multiple && <small>PR {pull.number} · {pullSubtitle(pull)}</small>}
    <p className="flow-pull-title">{pull.title}</p>
    <dl>
      <dt>Branch</dt><dd>{pull.branch}</dd>
      <dt>Checks</dt><dd>{pull.checks ? checks[pull.checks] : 'None'}</dd>
      <dt>Review</dt><dd>{pull.review ? reviews[pull.review] : 'None'}</dd>
    </dl>
    <button className="flow-terminal" onClick={() => run(hive.system.openExternal(pull.url))}>Open on GitHub</button>
  </section>
}
function Question({ activity }: { activity: AgentActivity }) {
  const question = activity.question!
  const section = useRef<HTMLElement>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  async function answer(index: number) {
    const body = section.current!
    const head = body.closest('.flow-node')?.querySelector<HTMLButtonElement>('.flow-head')
    let moved = false
    const focus = (event: FocusEvent) => {
      if (event.target instanceof Node && !body.contains(event.target) && event.target !== document.body) moved = true
    }
    document.addEventListener('focusin', focus)
    setSending(true); setError('')
    try {
      await hive.activity.answer(activity.id, question.id, index)
      if (!moved && head?.isConnected && (document.activeElement === document.body || body.contains(document.activeElement))) head.focus({ preventScroll: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e)); setSending(false)
    } finally {
      document.removeEventListener('focusin', focus)
    }
  }
  return <section className="flow-question" ref={section}>
    <p>{question.text}</p>
    <div className="flow-options">{question.answerable ? question.options.map((option, i) =>
      <button className="flow-button" key={i} disabled={sending} title={option.description} onClick={() => void answer(i)}>{option.label}</button>)
      : <button className="flow-button" onClick={() => run(showSession(activity.worktreeId, activity.terminalId))}>Answer in terminal</button>}</div>
    {error && <p>{error}</p>}
  </section>
}
function Card({ entry, open, folded, toggle, fold }: { entry: FlowEntry; open: boolean; folded: boolean; toggle: () => void; fold: () => void }) {
  const { node } = entry
  const a = node.activity
  const state = a ? activityState(a) : ''
  const pull = node.pulls?.[0]
  const expandable = !!(a || pull)
  const canFold = node.children.length > 0 && !expandable
  const detail = a ? subtitle(a) : pull ? (node.kind === 'worktree' ? 'PR ' + pull.number + ' · ' : '') + pullSubtitle(pull) : ''
  return <article data-flow-id={node.id} className={`flow-node ${node.kind} ${state}`} inert={!entry.visible}>
    <div className="flow-measure">
      {a && <svg className="flow-inner-thread" aria-hidden="true"><path /></svg>}
      <button className="flow-head" title={detail ? node.name + ' · ' + detail : node.name}
        aria-expanded={expandable ? open : canFold ? !folded : undefined}
        onClick={expandable ? toggle : canFold ? fold : undefined}
        disabled={!expandable && !canFold}>
        {a ? <StateIcon state={state}/> : node.kind === 'project' ? <RepoSeal name={node.name}/> : node.kind === 'worktree' || node.kind === 'pull' ? <Icon name={node.kind === 'pull' || pull ? 'pullRequest' : 'branch'} size={24}/> : null}
        <span className="flow-label"><span className="flow-name"><span className="flow-title" title={node.name}>{node.name}</span>{a && <AgentMark agent={a.agent} size={14}/>}</span>{detail && <small title={detail}>{detail}</small>}</span>
        {(expandable || canFold) && <span className="flow-chevron"><Icon name={(expandable ? open : !folded) ? 'up' : 'down'} size={18}/></span>}
      </button>
      {a && <div className="flow-body" data-open={open} inert={!open}>
        {a.question && <Question key={a.question.id} activity={a}/>}
        {(a.steps.length > 0 || a.next.length > 0) && <ol className="flow-steps">
          {a.steps.map(step => <Step key={step.id} activity={a} step={step} active={open && entry.visible}/>)}
          {a.next.slice(0, 5).map((title, i) => <li key={'next:' + i}><div className="flow-step pending"><StateIcon state="pending"/><span title={title}>{title}</span></div></li>)}
          {a.next.length > 5 && <li className="flow-next-more">+{a.next.length - 5} more</li>}
        </ol>}
        {!(a.question && !a.question.answerable) && <button className="flow-terminal" onClick={() => run(showSession(a.worktreeId, a.terminalId))}>Open terminal</button>}
      </div>}
      {pull && <div className="flow-body" data-open={open} inert={!open}>
        {node.pulls!.map(p => <PullDetails key={p.number} pull={p} multiple={node.pulls!.length > 1}/>)}
        {node.children.length > 0 && <button className="flow-terminal" aria-expanded={!folded} onClick={fold}>{folded ? 'Show agents' : 'Fold agents'}</button>}
      </div>}
    </div>
  </article>
}

type Motion = Record<'x' | 'y' | 'w' | 'h' | 'opacity', Spring>
const motion = (box: Box, opacity: number): Motion => ({
  x: { value: box.x, velocity: 0 }, y: { value: box.y, velocity: 0 },
  w: { value: box.w, velocity: 0 }, h: { value: box.h, velocity: 0 }, opacity: { value: opacity, velocity: 0 }
})

export function FlowTree({ roots, completions }: { roots: FlowNode[]; completions: Map<string, number> }) {
  const [filter, setFilter] = useState<FlowFilter>('all')
  const [folded, setFolded] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [overflow, setOverflow] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const jumpTarget = useRef<string | null>(null)
  const positions = useRef(new Map<string, Motion>())
  const wake = useRef<() => void>(() => {})
  const reduced = useData(s => s.settings.appearance.reduceEffects)
  const entries = useMemo(() => flattenFlow(roots, filter, folded), [roots, filter, folded])
  const agents = orderAgents(entries)
  const latest = useRef({ entries, reduced, open })
  latest.current = { entries, reduced, open }
  function toggle(set: typeof setOpen, id: string) {
    set(old => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next })
  }
  function jump(a: AgentActivity) {
    const id = 'agent:' + a.id
    setFilter('all')
    setFolded(old => {
      const next = new Set(old)
      let e = entries.find(e => e.node.id === id)
      while (e?.parent) {
        const parent = entries.find(n => n.node.id === e!.parent)
        next.delete(e.parent)
        e = parent
      }
      return next
    })
    setOpen(old => new Set([...old, id]))
    setOverflow(false)
    jumpTarget.current = id
    wake.current()
  }

  useLayoutEffect(() => {
    const el = stage.current!
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, last = 0, dirty = true
    let target = new Map<string, Box>()
    let wide = false
    let cards = new Map<string, HTMLElement>()
    let paths = new Map<string, SVGPathElement>()
    let runs = new Map<string, SVGPathElement>()
    let deliveries = new Map<string, SVGPathElement>()
    let entryThreads = new Map<string, SVGPathElement>()
    const deliveryTimings = new Map<string, { completed: number; travel: number; phase: number }>()
    let heads = new Map<string, number>()
    let initialized = false
    const height = { value: 0, velocity: 0 }
    function schedule() {
      if (!frame && !document.hidden) { last = 0; frame = requestAnimationFrame(tick) }
    }
    function invalidate() { dirty = true; schedule() }
    let stageWidth = el.clientWidth
    const observer = new ResizeObserver(changes => {
      if (changes.some(change => change.target !== el) || stageWidth !== el.clientWidth) {
        stageWidth = el.clientWidth
        invalidate()
      }
    })
    observer.observe(el)
    const observed = new Set<Element>()
    function layout() {
      const { entries, open } = latest.current
      cards = new Map([...el.querySelectorAll<HTMLElement>('[data-flow-id]')].map(c => [c.dataset.flowId!, c]))
      paths = new Map([...el.querySelectorAll<SVGPathElement>('[data-thread]')].map(p => [p.dataset.thread!, p]))
      runs = new Map([...el.querySelectorAll<SVGPathElement>('[data-run]')].map(p => [p.dataset.run!, p]))
      deliveries = new Map([...el.querySelectorAll<SVGPathElement>('[data-delivery]')].map(p => [p.dataset.delivery!, p]))
      entryThreads = new Map([...el.querySelectorAll<SVGPathElement>('[data-entry-thread]')].map(p => [p.dataset.entryThread!, p]))
      const width = el.clientWidth
      const preferred = entries.map((e): FlowWidth => {
        const head = cards.get(e.node.id)!.querySelector<HTMLElement>('.flow-head')!
        const expanded = open.has(e.node.id)
        const group = e.node.activity ? expanded ? 'open' : 'closed' : expanded && e.node.pulls?.length ? 'open-pull' : 'structure'
        let natural = 0
        if (group === 'structure') {
          const label = head.querySelector<HTMLElement>('.flow-label')!
          const text = [...label.querySelectorAll<HTMLElement>('.flow-title, small')]
          const textWidth = Math.max(0, ...text.map(item => {
            // Measure the actual text without the current column's flex constraint.
            item.style.width = 'max-content'
            item.style.flex = 'none'
            const measured = item.getBoundingClientRect().width
            item.style.width = ''
            item.style.flex = ''
            return measured
          }))
          const sides = [...head.children].filter(child => child !== label)
          const style = getComputedStyle(head)
          const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
          const gap = parseFloat(style.columnGap) * sides.length
          const icons = sides.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0)
          natural = Math.min(220, Math.ceil(textWidth + icons + padding + gap + 2))
        }
        return { id: e.node.id, depth: e.depth, group, preferred: group === 'open' ? 380 : group === 'open-pull' ? 300 : group === 'closed' ? e.depth > 2 ? 204 : 284 : natural }
      })
      const visibleIds = new Set(entries.filter(e => e.visible).map(e => e.node.id))
      const { widths, wide: useWide } = fitFlowWidths(preferred.filter(e => visibleIds.has(e.id)), width)
      const naturalWidths = new Map(preferred.map(e => [e.id, e.preferred]))
      const sizes = new Map<string, Pick<Box, 'w' | 'h' | 'head'>>()
      const current = new Set<Element>()
      for (const e of entries) {
        const card = cards.get(e.node.id)
        if (!card) continue
        const measure = card.firstElementChild as HTMLElement
        const indent = useWide ? 0 : Math.min(e.depth * 20, Math.max(0, width - 180))
        const w = Math.max(0, Math.min(width - indent, (widths.get(e.node.id) ?? naturalWidths.get(e.node.id)!)))
        measure.style.width = Math.max(0, w - 2) + 'px'
        current.add(measure)
        if (!observed.has(measure)) observer.observe(measure)
        const header = measure.querySelector<HTMLElement>('.flow-head')!
        const head = header.offsetHeight
        const thread = measure.querySelector<SVGPathElement>('.flow-inner-thread path')
        if (thread) {
          const origin = measure.getBoundingClientRect()
          const icon = header.querySelector<SVGElement>('.flow-state')!.getBoundingClientRect()
          const steps = measure.querySelectorAll<SVGElement>('.flow-steps .flow-state')
          const end = open.has(e.node.id) && steps.length ? steps[steps.length - 1]!.getBoundingClientRect() : icon
          const x = icon.left + icon.width / 2 - origin.left
          const y = icon.top + icon.height / 2 - origin.top
          const bottom = end.top + end.height / 2 - origin.top
          thread.setAttribute('d', `M-1 ${y}H${x}V${bottom}`)
        }
        sizes.set(e.node.id, { w, h: ((e.node.activity || e.node.pulls?.length) && !open.has(e.node.id) ? head : measure.offsetHeight) + 2, head })
        heads.set(e.node.id, header.getBoundingClientRect().height)
      }
      for (const item of observed) if (!current.has(item)) observer.unobserve(item)
      observed.clear(); current.forEach(item => observed.add(item))
      for (const id of completions.keys()) {
        if (!entries.some(e => e.node.activity?.id === id && e.visible)) completions.delete(id)
      }
      const result = layoutFlow(entries, sizes, width, useWide)
      target = result.boxes; wide = result.wide
      for (const e of entries) {
        const id = e.node.id
        if (!positions.current.has(id)) {
          const box = target.get(id) ?? { ...sizes.get(id)!, x: 0, y: 0 }
          const parent = e.parent && target.get(e.parent)
          positions.current.set(id, motion(initialized && parent ? { ...box, x: parent.x, y: parent.y } : box, initialized ? 0 : Number(e.visible)))
        }
      }
      for (const id of positions.current.keys()) if (!cards.has(id)) positions.current.delete(id)
      for (const id of deliveryTimings.keys()) if (!cards.has(id)) deliveryTimings.delete(id)
      heightTarget = result.height
      if (!initialized) height.value = heightTarget
      initialized = true
      dirty = false
    }
    let heightTarget = 0
    let lastTime = -1
    function tick(now: number) {
      frame = 0
      if (document.hidden) return
      if (dirty) layout()
      const immediate = latest.current.reduced || media.matches
      const dt = Math.min(.032, last ? (now - last) / 1000 : .016) / 2
      last = now
      let moving = false, busy = false
      const { entries } = latest.current
      for (const e of entries) {
        const id = e.node.id, m = positions.current.get(id)!, box = target.get(id)
        const parent = e.parent ? positions.current.get(e.parent) : undefined
        const values = box ?? { x: parent?.x.value ?? m.x.value, y: parent?.y.value ?? m.y.value, w: m.w.value, h: m.h.value }
        for (let i = 0; i < 2; i++) {
          for (const k of ['x', 'y', 'w', 'h'] as const) moving = spring(m[k], values[k], dt, immediate) || moving
          moving = spring(m.opacity, Number(!!box), dt, immediate, 150) || moving
        }
        const card = cards.get(id)!
        Object.assign(card.style, { transform: `translate(${m.x.value}px,${m.y.value}px)`, width: m.w.value + 'px', height: m.h.value + 'px', opacity: Math.max(0, Math.min(1, m.opacity.value)), visibility: m.opacity.value < .01 ? 'hidden' : 'visible' })
        busy ||= e.visible && working(e.node.activity)
      }
      for (const e of entries) {
        if (!e.parent) continue
        const id = e.node.id, m = positions.current.get(id)!, p = positions.current.get(e.parent)!
        const x = m.x.value, y = m.y.value + 1 + (heads.get(id) ?? 44) / 2
        const px = wide ? p.x.value + p.w.value : p.x.value + 10
        const py = wide ? p.y.value + 1 + (heads.get(e.parent) ?? 44) / 2 : p.y.value + p.h.value
        const mid = (px + x) / 2
        const path = wide ? `M${px} ${py}C${mid} ${py} ${mid} ${y} ${x} ${y}` : `M${px} ${py}V${Math.max(py,y-8)}Q${px} ${y} ${x} ${y}`
        const a = paths.get(id)!, r = runs.get(id)!
        a.setAttribute('d', path); r.setAttribute('d', path)
        a.style.opacity = String(Math.max(0,m.opacity.value))
        const entryThread = entryThreads.get(id)
        if (entryThread) {
          entryThread.setAttribute('d', `M${x - .5} ${y}H${x + 1.5}`)
          entryThread.style.opacity = a.style.opacity
        }
        const completed = e.node.activity && completions.get(e.node.activity.id)
        const check = cards.get(id)?.querySelector<SVGPathElement>('.flow-head .flow-check')
        const delivery = deliveries.get(id)!
        let deliver = false
        if (completed !== undefined && e.visible && activityState(e.node.activity!) === 'done' && !immediate) {
          const checkStart = x + 16 + 7.5 * 24 / 26
          const checkY = y + .5 * 24 / 26
          delivery.setAttribute('d', path + `L${checkStart} ${checkY}l${3.7 * 24 / 26} ${3.7 * 24 / 26} ${7.3 * 24 / 26} ${-8 * 24 / 26}`)
          const length = delivery.getTotalLength()
          const outerLength = r.getTotalLength()
          const checkLength = (Math.hypot(3.7, 3.7) + Math.hypot(7.3, 8)) * 24 / 26
          const approach = length - checkLength
          let timing = deliveryTimings.get(id)
          if (!timing || timing.completed !== completed) {
            const phase = Math.min(1, ((completed / 24) % 100) / 100 + .14)
            const remaining = Math.max(0, approach - outerLength * phase)
            timing = { completed, phase, travel: Math.min(480, remaining / Math.max(1, outerLength) * 2400) }
            deliveryTimings.set(id, timing)
          }
          const start = outerLength * timing.phase
          const remaining = Math.max(0, approach - start)
          const travel = timing.travel
          const elapsed = Math.max(0, now - completed)
          const finish = Math.max(0, Math.min(1, (elapsed - travel) / 180))
          deliver = finish < 1
          if (deliver) {
            moving = true
            const end = elapsed < travel ? start + remaining * elapsed / travel : approach + checkLength * finish
            const segment = Math.min(end, outerLength * .14 * (1 - finish) + checkLength * finish)
            delivery.style.opacity = '1'
            delivery.style.strokeDasharray = `0 ${Math.max(0, end - segment)} ${Math.max(0, segment)} ${length + 1}`
            if (check) check.style.strokeDashoffset = '1'
          }
        }
        if (!deliver) {
          deliveryTimings.delete(id)
          delivery.style.opacity = '0'
          if (completed !== undefined && e.node.activity) completions.delete(e.node.activity.id)
          r.style.strokeDasharray = immediate ? 'none' : '14 86'
          r.style.strokeDashoffset = String(-(now / 24) % 100)
          if (check) check.style.strokeDashoffset = '0'
        }
        r.style.opacity = String((!deliver && e.visible && e.busy) ? Math.max(0,m.opacity.value) : 0)
      }
      for (let i = 0; i < 2; i++) moving = spring(height, heightTarget, dt, immediate) || moving
      el.style.height = Math.max(0, height.value) + 'px'
      const second = Math.floor(Date.now() / 1000)
      if (second !== lastTime) {
        lastTime = second
        for (const time of el.querySelectorAll<HTMLElement>('.flow-node:not([inert]) .flow-body[data-open=true] time[data-start]')) time.textContent = duration(Date.now() - Number(time.dataset.start))
      }
      const selected = bar.current?.querySelector<HTMLElement>('[aria-pressed=true]')
      const underline = bar.current?.querySelector<HTMLElement>('.flow-underline')
      if (selected && underline) { underline.style.width = selected.offsetWidth + 'px'; underline.style.transform = `translateX(${selected.offsetLeft}px)` }
      if (jumpTarget.current && !moving) {
        const card = cards.get(jumpTarget.current)
        card?.scrollIntoView({ block: 'center', behavior: immediate ? 'instant' : 'smooth' })
        card?.querySelector('button')?.focus({ preventScroll: true })
        jumpTarget.current = null
      }
      if (moving || busy) frame = requestAnimationFrame(tick)
    }
    const visibility = () => {
      cancelAnimationFrame(frame); frame = 0
      el.dataset.hidden = String(document.hidden)
      if (!document.hidden) invalidate()
    }
    document.addEventListener('visibilitychange', visibility)
    media.addEventListener('change', invalidate)
    document.fonts.addEventListener('loadingdone', invalidate)
    wake.current = invalidate
    invalidate()
    return () => {
      cancelAnimationFrame(frame); observer.disconnect()
      document.removeEventListener('visibilitychange', visibility)
      media.removeEventListener('change', invalidate)
      document.fonts.removeEventListener('loadingdone', invalidate)
    }
  }, [completions])
  useLayoutEffect(() => { wake.current() }, [entries, open, reduced, filter, overflow])
  return <>
    <div className="flow-scroll">
      {!entries.some(e => e.visible) && <p className="flow-empty">{filter === 'need' ? 'Nothing needs you right now.' : 'No agents open.'}</p>}
      <div className="flow-tree" ref={stage}>
        <svg className="flow-lines" aria-hidden="true">
          {entries.filter(e => e.parent).map(e => <g key={e.node.id}><path data-thread={e.node.id}/><path className="flow-run" data-run={e.node.id} pathLength="100"/></g>)}
        </svg>
        {entries.map(e => <Card key={e.node.id} entry={e} open={open.has(e.node.id)} folded={folded.has(e.node.id)}
          toggle={() => toggle(setOpen, e.node.id)} fold={() => toggle(setFolded, e.node.id)}/>)}
        <svg className="flow-lines flow-deliveries" aria-hidden="true">{entries.filter(e => e.parent && e.node.activity).map(e => <path className="flow-entry-thread" key={e.node.id + '-entry'} data-entry-thread={e.node.id}/>)}{entries.filter(e => e.parent).map(e => <path key={e.node.id} data-delivery={e.node.id}/>)}</svg>
      </div>
    </div>
    <nav className="flow-bar" aria-label="Flow controls">
      <div className="flow-tabs" ref={bar}><i className="flow-underline"/>{(['all', 'active', 'need'] as const).map((f, i) => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{['All', 'Active', 'Needs you'][i]}</button>)}</div>
      {!!agents.length && <div className="flow-jumps">
        {agents.slice(0, agents.length > 6 ? 5 : 6).map(a => <button key={a.id} className={activityState(a)} title={a.title} aria-label={'Go to ' + a.title + ', ' + activityState(a) + ', ' + subtitle(a)} onClick={() => jump(a)}><StateIcon state={activityState(a)}/></button>)}
        {agents.length > 6 && <button aria-expanded={overflow} onClick={() => setOverflow(!overflow)}>+{agents.length - 5}</button>}
        {overflow && agents.length > 6 && <div className="flow-overflow">{agents.slice(5).map(a => <button key={a.id} onClick={() => jump(a)}><StateIcon state={activityState(a)}/>{a.title}</button>)}</div>}
      </div>}
    </nav>
  </>
}
