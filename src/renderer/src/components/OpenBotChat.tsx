import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { HiveError, type OpenBotAgent, type OpenBotChat as Chat, type OpenBotMessage, type OpenBotState } from '@shared/contract'
import { hive } from '../api'
import { run } from '../state/data'
import { activityState, activityTimeLabel } from '../state/flow'
import { dayLabel, deliveryLabel, groupChat, pendingInChat, type PendingMessage } from '../state/openbotChat'
import { FlowStep, StateIcon } from './FlowActivity'
import { OpenBotFace } from './OpenBotFace'
import { OpenBotRequests } from './OpenBotActions'
import { OpenBotGuide } from './OpenBotGuide'
import { Prose } from './Prose'
import { Icon } from './Icons'
import { AgentMark } from './AgentMark'
import { RoutineActions, RoutineRun, RoutineSchedule } from './OpenBotRoutine'

export type ChatDraft = { text: string; pending?: PendingMessage[]; error?: string }
export const emptyDraft: ChatDraft = { text: '' }
/** Then it is in OpenBot, wherever OpenBot shows it. */
const PENDING_MS = 20_000
let nextPendingId = 0
const readMarks = new Map<string, Set<number>>()

// The clock of the header ticks every second, and a long chat is slow to draw.
const Message = memo(function Message({ message, routine }: { message: OpenBotMessage; routine: boolean }) {
  const time = new Date(message.at)
  return <article className={'openbot-chat-message ' + message.from} data-message={message.id} title={time.toLocaleString()}>
    {message.from === 'note' && message.run ? <div className="openbot-run-note"><Icon name="clock" size={13}/>{message.run.routine}<RoutineRun run={message.run}/></div> : <>
    {message.by && <small className="openbot-author">{routine && <Icon name="clock" size={13}/>} {message.by}</small>}
    {message.run && message.from === 'user' && (message.text.length > 220 || message.text.split('\n').length > 3)
      ? <details className="openbot-instruction"><summary><span className="openbot-instruction-start">{message.text.split('\n').slice(0, 3).join('\n').slice(0, 220)}…</span><span className="openbot-instruction-less">Show less</span></summary><Prose text={message.text}/></details>
      : <Prose text={message.text}/>}
    {message.run && <RoutineRun run={message.run}/>}
    {!!message.files.length && <div className="openbot-files">{message.files.map((file, i) => <span key={i}><Icon name="file" size={14}/>{file}</span>)}</div>}
    {message.status !== 'sent' && <small>{message.status === 'queued' ? 'Waits for it to finish' : message.error ? 'Failed: ' + message.error : 'Failed'}</small>}
    </>}
    <time className="flow-sr" dateTime={time.toISOString()}>{time.toLocaleString()}</time>
  </article>
})

function PendingBubble({ pending, agentId, updateDraft }: { pending: PendingMessage; agentId: string; updateDraft: (change: (old: ChatDraft) => ChatDraft) => void }) {
  const update = useRef(updateDraft)
  update.current = updateDraft
  const { id, deliveryId, sending, expired } = pending
  const terminal = ['done', 'failed', 'stopped'].includes(pending.delivery?.status ?? '')
  const over = expired || pending.delivery?.status === 'done'
  useEffect(() => {
    if (!over) return
    // The chat had its time to show it. It is in OpenBot, wherever OpenBot shows it.
    const timer = setTimeout(() => update.current(old => ({ ...old, pending: old.pending?.filter(item => item.id !== id) })), expired ? 0 : PENDING_MS)
    return () => clearTimeout(timer)
  }, [id, over, expired])
  useEffect(() => {
    if (sending || expired || terminal || deliveryId === undefined) return
    let live = true
    let reading = false
    let lastAnswer = pending.lastAnswer ?? pending.at
    function change(next: Partial<PendingMessage>, restore = false) {
      update.current(old => ({
        ...old,
        text: restore && !old.text ? pending.text : old.text,
        pending: old.pending?.map(item => item.id === id ? { ...item, ...next } : item)
      }))
    }
    if (deliveryId === null) {
      const timer = setTimeout(() => update.current(old => ({ ...old, pending: old.pending?.filter(item => item.id !== id) })), Math.max(0, PENDING_MS - (Date.now() - pending.at)))
      return () => clearTimeout(timer)
    }
    async function poll() {
      if (!live || reading || document.hidden) return
      reading = true
      try {
        const delivery = await hive.openbot.delivery(agentId, deliveryId!)
        if (!live) return
        lastAnswer = Date.now()
        change({ delivery, lastAnswer, pollError: undefined }, delivery.status === 'failed')
      } catch (reason) {
        if (!live) return
        const missing = reason instanceof HiveError && reason.code === 'not-found'
        change({ expired: Date.now() - lastAnswer >= PENDING_MS, pollError: missing ? undefined : (reason as Error).message })
      } finally { reading = false }
    }
    const timer = setInterval(() => void poll(), 2000)
    document.addEventListener('visibilitychange', poll)
    void poll()
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', poll) }
  }, [agentId, id, deliveryId, sending, expired, terminal])
  return <article className="openbot-chat-message user"><Prose text={pending.text}/><small role="status">{deliveryLabel(pending)}</small>{pending.pollError && <small role="alert">{pending.pollError}</small>}</article>
}

export function OpenBotChat({ agent, state, now, draft, updateDraft }: {
  agent: OpenBotAgent; state: OpenBotState; now: number; draft: ChatDraft; updateDraft: (change: (old: ChatDraft) => ChatDraft) => void
}) {
  const [chat, setChat] = useState<Chat | null>(null)
  const [limit, setLimit] = useState(60)
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')
  const [fresh, setFresh] = useState(false)
  const [ready, setReady] = useState(false)
  const history = useRef<HTMLDivElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const composer = useRef<HTMLTextAreaElement>(null)
  const footer = useRef<HTMLElement>(null)
  const guideFocused = useRef(false)
  const previousReachable = useRef(agent.reachable)
  const current = useRef<Chat | null>(null)
  const scroll = useRef<{ stick: boolean; anchor?: HTMLElement; top?: number; previousHeight?: number } | null>(null)
  const sending = useRef(false)
  const [loading, setLoading] = useState(true)
  const pending = draft.pending ?? []
  const unmatched = pending.filter(item => !chat || !pendingInChat(item, chat.messages))
  const blocked = pending.some(item => item.sending || item.deliveryId === null)
  function scrollParent() {
    const node = history.current
    return node && getComputedStyle(node).overflowY === 'auto' ? node : node?.closest<HTMLElement>('.flow-scroll')
  }
  function atBottom() {
    const parent = scrollParent(), end = bottom.current
    return !!parent && !!end && end.getBoundingClientRect().bottom <= parent.getBoundingClientRect().bottom + 40 &&
      end.getBoundingClientRect().bottom >= parent.getBoundingClientRect().top
  }
  function goBottom() {
    const parent = scrollParent(), end = bottom.current
    if (parent && end) {
      const target = parent === history.current ? end : footer.current ?? end
      const delta = target.getBoundingClientRect().bottom - parent.getBoundingClientRect().bottom
      if (delta > 0 || parent === history.current) parent.scrollTop += delta
    }
    following.current = true
    setFresh(false)
  }
  useEffect(() => {
    let obsolete = false
    setLoading(true)
    setError('')
    hive.openbot.chat(agent.id, limit).then(value => {
      if (obsolete) return
      const parent = scrollParent()
      const visible = (node: HTMLElement) => node.getBoundingClientRect().bottom > (parent?.getBoundingClientRect().top ?? 0) && node.getBoundingClientRect().height > 0
      const anchor = Array.from(history.current?.querySelectorAll<HTMLElement>('[data-message]') ?? []).find(visible) ??
        Array.from(history.current?.querySelectorAll<HTMLElement>('[data-group]') ?? []).find(visible)
      const old = current.current
      const loadingEarlier = !!old && value.messages[0]?.id !== old.messages[0]?.id && value.messages.at(-1)?.id === old.messages.at(-1)?.id
      const stick = !old || (!loadingEarlier && atBottom())
      following.current = stick
      scroll.current = { stick, anchor, top: anchor?.getBoundingClientRect().top, previousHeight: loadingEarlier ? parent?.scrollHeight : undefined }
      if (!stick && old && value.messages.at(-1)?.id !== old.messages.at(-1)?.id) setFresh(true)
      current.current = value
      setChat(value)
    }, reason => { if (!obsolete) setError(reason.message ?? String(reason)) })
      .finally(() => { if (!obsolete) setLoading(false) })
    return () => { obsolete = true }
  }, [agent.id, agent.chatVersion, limit, retry])
  useLayoutEffect(() => {
    const adjustment = scroll.current
    scroll.current = null
    if (!adjustment) return
    if (adjustment.stick) goBottom()
    else {
      const parent = scrollParent()
      const oldAnchor = adjustment.anchor
      const anchor = oldAnchor?.isConnected ? oldAnchor : Array.from(history.current?.querySelectorAll<HTMLElement>('[data-message], [data-group]') ?? []).find(node =>
        oldAnchor && (oldAnchor.dataset.message ? node.dataset.message === oldAnchor.dataset.message : node.dataset.group === oldAnchor.dataset.group))
      if (parent && anchor && adjustment.top !== undefined) parent.scrollTop += anchor.getBoundingClientRect().top - adjustment.top
      else if (parent && adjustment.previousHeight !== undefined) parent.scrollTop += parent.scrollHeight - adjustment.previousHeight
    }
  }, [chat])
  useEffect(() => {
    const node = history.current
    const page = node?.closest<HTMLElement>('.flow-scroll')
    function onScroll() {
      following.current = atBottom()
      if (following.current) setFresh(false)
    }
    node?.addEventListener('scroll', onScroll)
    page?.addEventListener('scroll', onScroll)
    const observer = new ResizeObserver(() => { if (following.current && current.current) goBottom() })
    if (content.current) observer.observe(content.current)
    if (node) observer.observe(node)
    return () => {
      observer.disconnect()
      node?.removeEventListener('scroll', onScroll)
      page?.removeEventListener('scroll', onScroll)
    }
  }, [])
  useEffect(() => {
    if (!chat) return
    const node = history.current
    const page = node?.closest<HTMLElement>('.flow-scroll')
    let frame = 0
    let seen = false
    function check() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!chat || document.hidden || !document.hasFocus()) return
        const parent = scrollParent()
        const end = bottom.current
        if (!parent || !end) return
        const viewport = parent.getBoundingClientRect()
        const endRect = end.getBoundingClientRect()
        // The actual last group can precede steps, requests and pending sends.
        const groups = node?.querySelectorAll<HTMLElement>('[data-group]')
        const last = groups?.[groups.length - 1]
        if (!last) return
        const rect = last.getBoundingClientRect()
        if (rect.bottom > Math.max(viewport.top, 0) && rect.top < Math.min(viewport.bottom, window.innerHeight)) seen = true
        if (!seen || !atBottom() || endRect.bottom > Math.min(viewport.bottom, window.innerHeight) + 1 ||
            endRect.top < Math.max(viewport.top, 0)) return
        const marks = readMarks.get(agent.id) ?? new Set<number>()
        if (marks.has(chat.readMark)) return
        marks.add(chat.readMark)
        readMarks.set(agent.id, marks)
        void hive.openbot.markRead(agent.id, chat.readMark).catch(() => {})
      })
    }
    node?.addEventListener('scroll', check)
    page?.addEventListener('scroll', check)
    window.addEventListener('focus', check)
    window.addEventListener('resize', check)
    document.addEventListener('visibilitychange', check)
    const observer = new ResizeObserver(check)
    if (node) observer.observe(node)
    if (content.current) observer.observe(content.current)
    if (page) observer.observe(page)
    check()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      node?.removeEventListener('scroll', check)
      page?.removeEventListener('scroll', check)
      window.removeEventListener('focus', check)
      window.removeEventListener('resize', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [agent.id, chat])
  useEffect(() => {
    if (chat && pending.some(item => pendingInChat(item, chat.messages))) {
      updateDraft(old => {
        const failed = old.pending?.find(item => item.delivery?.status !== 'failed' && chat.messages.some(message => message.status === 'failed' && pendingInChat(item, [message])))
        return { ...old, text: old.text || failed?.text || '', pending: old.pending?.filter(item => !pendingInChat(item, chat.messages)) }
      })
    }
  }, [chat, draft.pending, updateDraft])
  useEffect(() => {
    const clearFocus = (e: FocusEvent) => { if (!footer.current?.contains(e.target as Node)) guideFocused.current = false }
    document.addEventListener('focusin', clearFocus)
    return () => document.removeEventListener('focusin', clearFocus)
  }, [])
  useLayoutEffect(() => {
    if (agent.reachable && !previousReachable.current) {
      setReady(true)
      if (guideFocused.current) composer.current?.focus({ preventScroll: true })
    }
    previousReachable.current = agent.reachable
  }, [agent.reachable])
  useLayoutEffect(() => {
    const input = composer.current
    if (input) {
      input.style.height = 'auto'
      input.style.height = input.scrollHeight + 'px'
    }
  }, [draft.text, agent.reachable])
  async function send() {
    if (sending.current || blocked || !draft.text.trim() || !agent.reachable) return
    following.current = true
    sending.current = true
    const original = draft.text
    const text = original.trim()
    const message: PendingMessage = { id: ++nextPendingId, text, at: Date.now(), known: chat?.messages.map(m => m.id) ?? [], sending: true }
    updateDraft(old => ({ text: '', pending: [...(old.pending ?? []).filter(item => !['failed', 'stopped'].includes(item.delivery?.status ?? '')), message] }))
    requestAnimationFrame(goBottom)
    try {
      const deliveryId = await hive.openbot.send(agent.id, text)
      updateDraft(old => ({ ...old, pending: old.pending?.map(item => item.id === message.id ? { ...item, deliveryId, sending: false, lastAnswer: Date.now() } : item) }))
      setRetry(n => n + 1)
    } catch (reason) {
      updateDraft(old => ({ ...old, text: old.text || original, pending: old.pending?.filter(item => item.id !== message.id), error: reason instanceof Error ? reason.message : String(reason) }))
    } finally { sending.current = false }
  }
  const groups = useMemo(() => groupChat(chat?.messages ?? []), [chat])
  const isRoutine = (message: OpenBotMessage) => !!message.run || !!message.by && state.routines.some(r => r.name === message.by)
  const routines = state.routines.filter(routine => routine.agentId === agent.id)
  const next = Math.min(...routines.filter(routine => routine.active && routine.nextRunAt !== null && routine.nextRunAt >= now).map(routine => routine.nextRunAt!))
  const minutes = Math.ceil((next - now) / 60_000)
  const active = agent.state === 'working' || agent.state === 'needs-input'
  return <section className="flow-tile flow-main openbot-chat">
    <header className="openbot-chat-head">
      <OpenBotFace avatar={agent.avatar} size={36}/><div>
        <h2 className="flow-focus-target" tabIndex={-1}>{agent.name}</h2>
        <div className="openbot-chat-meta"><small className={'flow-tone flow-state-label ' + activityState(agent)}><StateIcon state={activityState(agent)}/>{activityTimeLabel(agent, now)}</small>
          <small className="openbot-provider">{agent.agent && <AgentMark agent={agent.agent} size={14}/>} {agent.provider}</small></div>
      </div>
      {agent.reachable && <button className="flow-button" onClick={() => run(hive.openbot.open())}>Show OpenBot</button>}
    </header>
    {!!routines.length && <details className="openbot-chat-routines">
      <summary>{routines.length} {routines.length === 1 ? 'routine' : 'routines'}{Number.isFinite(next) && ' · next in ' + (minutes >= 60 ? Math.ceil(minutes / 60) + ' h' : minutes + ' min')}</summary>
      <div className="openbot-chat-routine-list">{routines.map(routine => <section key={routine.id} className="openbot-routine">
        <strong>{routine.name}</strong><RoutineSchedule routine={routine} now={now}/><RoutineActions routine={routine} agent={agent} status={state.status}/>
      </section>)}</div>
    </details>}
    <div ref={history} className="openbot-history">
      {fresh && <button className="flow-button openbot-new" onClick={goBottom}>New messages ↓</button>}
      <div ref={content} className="openbot-history-content">
      {chat?.more && limit < 500 && <button className="flow-button openbot-earlier" disabled={loading} onClick={() => setLimit(n => Math.min(500, n + 60))}>Show earlier messages</button>}
      {error && <p role="alert" className="form-error">{error} <button className="flow-button" onClick={() => setRetry(n => n + 1)}>Try again</button></p>}
      {!chat && loading && <p className="flow-muted">Loading messages…</p>}
      {chat && !chat.messages.length && !unmatched.length && <p className="flow-muted openbot-empty">No messages yet.</p>}
      {groups.map((group, index) => <div key={group.messages[0]!.id} className="openbot-chat-group" data-group={group.messages[0]!.id}>
        {groups[index - 1]?.day !== group.day && <p className="openbot-day">{dayLabel(group.messages[0]!.at, now)}</p>}
        {group.progress ? <details open={index === groups.length - 1 && agent.state === 'working'}>
          <summary>{group.messages.length} {group.messages.length === 1 ? 'update' : 'updates'}</summary>
          {group.messages.map(message => <Message key={message.id} message={message} routine={isRoutine(message)}/>)}
        </details> : group.messages.map(message => <Message key={message.id} message={message} routine={isRoutine(message)}/>)}
      </div>)}
      {!!agent.steps.length && <details key={agent.steps[0]!.id} open={active} className="openbot-turn"><summary>{active ? 'Current steps' : 'Steps from last turn'}</summary>
        <ol className="flow-steps">{agent.steps.map(step => <FlowStep key={step.id} activity={agent} step={step} now={now} openbot/>)}</ol>
      </details>}
      {agent.failure && <p className="flow-tone failed">{agent.failure}</p>}
      {agent.state === 'needs-input' && (agent.reachable ? <OpenBotRequests agent={agent} status={state.status}/> : <p>{agent.question || 'It needs you in OpenBot'}</p>)}
      {unmatched.map(item => <PendingBubble key={item.id} pending={item} agentId={agent.id} updateDraft={updateDraft}/>)}
      <div ref={bottom}/>
    </div></div>
    <footer ref={footer} className="openbot-chat-footer" onFocusCapture={() => { if (!agent.reachable) guideFocused.current = true }}
      onBlurCapture={e => { if (e.relatedTarget && !footer.current?.contains(e.relatedTarget)) guideFocused.current = false }}>
      {agent.reachable ? <form className="openbot-message" onSubmit={e => { e.preventDefault(); void send() }}>
        {ready && <small role="status">You can write to {agent.name} now</small>}
        <textarea ref={composer} rows={1} aria-label={'Message ' + agent.name} placeholder={'Message ' + agent.name} value={draft.text}
          onChange={e => updateDraft(old => ({ ...old, text: e.target.value }))} readOnly={pending.some(item => item.sending)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }}/>
        <div className="openbot-compose-actions">{agent.state === 'working' && <small>Waits for {agent.name} to finish</small>}
          <button className="flow-button flow-primary" disabled={blocked || !draft.text.trim()}>Send</button></div>
        {draft.error && <p className="form-error" role="alert">{draft.error}</p>}
      </form> : <OpenBotGuide status={state.status} agent={agent}/>}
    </footer>
  </section>
}
