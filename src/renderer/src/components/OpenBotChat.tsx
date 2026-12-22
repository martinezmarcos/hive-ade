import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HiveError, type OpenBotAgent, type OpenBotChat as Chat, type OpenBotState } from '@shared/contract'
import { hive } from '../api'
import { run } from '../state/data'
import { activityState, activityTimeLabel } from '../state/flow'
import { deliveryLabel, pendingInChat, type PendingMessage } from '../state/openbotChat'
import { FlowStep, StateIcon } from './FlowActivity'
import { OpenBotFace } from './OpenBotFace'
import { OpenBotRequests } from './OpenBotActions'
import { OpenBotGuide } from './OpenBotGuide'
import { Prose } from './Prose'
import { OpenBotHistory } from './OpenBotHistory'
import { OpenBotChatControls } from './OpenBotChatControls'
import { RoutineActions, RoutineSchedule } from './OpenBotRoutine'

export type ChatDraft = { text: string; pending?: PendingMessage[]; error?: string }
export const emptyDraft: ChatDraft = { text: '' }
/** Then it is in OpenBot, wherever OpenBot shows it. */
const PENDING_MS = 20_000
let nextPendingId = 0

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
  const [retry, setRetry] = useState(0)
  const [ready, setReady] = useState(false)
  const composer = useRef<HTMLTextAreaElement>(null)
  const footer = useRef<HTMLElement>(null)
  const guideFocused = useRef(false)
  const previousReachable = useRef(agent.reachable)
  const goBottom = useRef<() => void>(null)
  const sending = useRef(false)
  const pending = draft.pending ?? []
  const unmatched = pending.filter(item => !chat || !pendingInChat(item, chat.messages))
  const blocked = pending.some(item => item.sending || item.deliveryId === null)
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
    sending.current = true
    const original = draft.text
    const text = original.trim()
    const message: PendingMessage = { id: ++nextPendingId, text, at: Date.now(), known: chat?.messages.map(m => m.id) ?? [], sending: true }
    updateDraft(old => ({ text: '', pending: [...(old.pending ?? []).filter(item => !['failed', 'stopped'].includes(item.delivery?.status ?? '')), message] }))
    requestAnimationFrame(() => goBottom.current?.())
    try {
      const deliveryId = await hive.openbot.send(agent.id, text)
      updateDraft(old => ({ ...old, pending: old.pending?.map(item => item.id === message.id ? { ...item, deliveryId, sending: false, lastAnswer: Date.now() } : item) }))
      setRetry(n => n + 1)
    } catch (reason) {
      updateDraft(old => ({ ...old, text: old.text || original, pending: old.pending?.filter(item => item.id !== message.id), error: reason instanceof Error ? reason.message : String(reason) }))
    } finally { sending.current = false }
  }
  const routines = state.routines.filter(routine => routine.agentId === agent.id)
  const next = Math.min(...routines.filter(routine => routine.active && routine.nextRunAt !== null && routine.nextRunAt >= now).map(routine => routine.nextRunAt!))
  const minutes = Math.ceil((next - now) / 60_000)
  const active = agent.state === 'working' || agent.state === 'needs-input'
  return <section className="flow-tile flow-main openbot-chat">
    <header className="openbot-chat-head">
      <OpenBotFace avatar={agent.avatar} size={36}/><div>
        <h2 className="flow-focus-target" tabIndex={-1}>{agent.name}</h2>
        <div className="openbot-chat-meta"><small className={'flow-tone flow-state-label ' + activityState(agent)}><StateIcon state={activityState(agent)}/>{activityTimeLabel(agent, now)}</small>
          <OpenBotChatControls agent={agent} pending={pending} queued={!!chat?.messages.some(message => message.status === 'queued')}/></div>
      </div>
      {agent.reachable && <button className="flow-button" onClick={() => run(hive.openbot.open())}>Show OpenBot</button>}
    </header>
    {!!routines.length && <details className="openbot-chat-routines">
      <summary>{routines.length} {routines.length === 1 ? 'routine' : 'routines'}{Number.isFinite(next) && ' · next in ' + (minutes >= 60 ? Math.ceil(minutes / 60) + ' h' : minutes + ' min')}</summary>
      <div className="openbot-chat-routine-list">{routines.map(routine => <section key={routine.id} className="openbot-routine">
        <strong>{routine.name}</strong><RoutineSchedule routine={routine} now={now}/><RoutineActions routine={routine} agent={agent} status={state.status}/>
      </section>)}</div>
    </details>}
    <OpenBotHistory kind="chat" id={agent.id} version={agent.chatVersion} state={state} now={now} working={agent.state === 'working'} chat={chat} setChat={setChat} footer={footer} refresh={retry} scrollToBottom={goBottom} hasPending={!!unmatched.length}>
      {!!agent.steps.length && <details key={agent.steps[0]!.id} open={active} className="openbot-turn"><summary>{active ? 'Current steps' : 'Steps from last turn'}</summary>
        <ol className="flow-steps">{agent.steps.map(step => <FlowStep key={step.id} activity={agent} step={step} now={now} openbot/>)}</ol>
      </details>}
      {agent.failure && <p className="flow-tone failed">{agent.failure}</p>}
      {agent.state === 'needs-input' && (agent.reachable ? <OpenBotRequests agent={agent} status={state.status}/> : <p>{agent.question || 'It needs you in OpenBot'}</p>)}
      {unmatched.map(item => <PendingBubble key={item.id} pending={item} agentId={agent.id} updateDraft={updateDraft}/>)}
    </OpenBotHistory>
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
