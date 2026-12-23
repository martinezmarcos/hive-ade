import { memo, useEffect, useLayoutEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import type { OpenBotChat as Chat, OpenBotMessage, OpenBotState } from '@shared/contract'
import { hive } from '../api'
import { dayLabel, groupChat } from '../state/openbotChat'
import { Prose } from './Prose'
import { Icon } from './Icons'
import { RoutineRun } from './OpenBotRoutine'
import { OpenBotFace } from './OpenBotFace'

const readMarks = new Map<string, Set<number>>()

// The clock of the header ticks every second, and a long chat is slow to draw.
const Message = memo(function Message({ message, routine, channel }: { message: OpenBotMessage; routine: boolean; channel: boolean }) {
  const time = new Date(message.at)
  return <article className={'openbot-chat-message ' + message.from} data-message={message.id} title={time.toLocaleString()}>
    {message.from === 'note' && message.run ? <div className="openbot-run-note"><Icon name="clock" size={13}/>{message.run.routine}<RoutineRun run={message.run}/></div> : <>
    {message.by && (!channel || !message.agentId) && <small className="openbot-author">{routine && <Icon name="clock" size={13}/>} {message.by}</small>}
    {channel && message.from === 'note' && message.by && (message.text.length > 160 || message.text.split('\n').length > 3) ? <details className="openbot-instruction openbot-channel-note"><summary><span className="openbot-instruction-start">{message.text}</span><span className="openbot-instruction-less">Show less</span></summary><Prose text={message.text}/></details> : message.run && message.from === 'user' && (message.text.length > 220 || message.text.split('\n').length > 3)
      ? <details className="openbot-instruction"><summary><span className="openbot-instruction-start">{message.text.split('\n').slice(0, 3).join('\n').slice(0, 220)}…</span><span className="openbot-instruction-less">Show less</span></summary><Prose text={message.text}/></details>
      : <Prose text={message.text}/>}
    {message.run && <RoutineRun run={message.run}/>}
    {!!message.files.length && <div className="openbot-files">{message.files.map((file, i) => <span key={i}><Icon name="file" size={14}/>{file}</span>)}</div>}
    {message.status !== 'sent' && <small>{message.status === 'queued' ? 'Waits for it to finish' : message.error ? 'Failed: ' + message.error : 'Failed'}</small>}
    </>}
    <time className="flow-sr" dateTime={time.toISOString()}>{time.toLocaleString()}</time>
  </article>
})

function ProgressMessages({ initialOpen, count, children }: { initialOpen: boolean; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(initialOpen)
  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{count} {count === 1 ? 'update' : 'updates'}</summary>
    {children}
  </details>
}

export function OpenBotHistory({ kind, id, version, state, now, working = false, chat, setChat, footer, refresh = 0, scrollToBottom, hasPending = false, children }: {
  kind: 'chat' | 'channel' | 'thread'; id: string; version: number; state: OpenBotState; now: number; working?: boolean
  chat: Chat | null; setChat: (chat: Chat) => void; footer: RefObject<HTMLElement | null>; refresh?: number
  scrollToBottom?: Ref<() => void>; hasPending?: boolean; children?: ReactNode
}) {
  const [limit, setLimit] = useState(60)
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')
  const [fresh, setFresh] = useState(false)
  const history = useRef<HTMLDivElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const current = useRef<Chat | null>(null)
  const scroll = useRef<{ stick: boolean; anchor?: HTMLElement; top?: number; previousHeight?: number } | null>(null)
  const [loading, setLoading] = useState(true)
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
  useImperativeHandle(scrollToBottom, () => goBottom)
  useEffect(() => {
    let obsolete = false
    setLoading(true)
    setError('')
    hive.openbot[kind](id, limit).then(value => {
      if (obsolete) return
      const parent = scrollParent()
      const visible = (node: HTMLElement) => node.getBoundingClientRect().bottom > (parent?.getBoundingClientRect().top ?? 0) && node.getBoundingClientRect().height > 0
      const anchor = Array.from(history.current?.querySelectorAll<HTMLElement>('[data-message]') ?? []).find(visible) ??
        Array.from(history.current?.querySelectorAll<HTMLElement>('[data-group], .openbot-reset') ?? []).find(visible)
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
  }, [kind, id, version, limit, retry, refresh])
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
    if (!chat || kind === 'thread') return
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
        const groups = node?.querySelectorAll<HTMLElement>('[data-group], .openbot-reset')
        const last = groups?.[groups.length - 1]
        if (!last) return
        const rect = last.getBoundingClientRect()
        if (rect.bottom > Math.max(viewport.top, 0) && rect.top < Math.min(viewport.bottom, window.innerHeight)) seen = true
        if (!seen || !atBottom() || endRect.bottom > Math.min(viewport.bottom, window.innerHeight) + 1 ||
            endRect.top < Math.max(viewport.top, 0)) return
        const marks = readMarks.get(kind + id) ?? new Set<number>()
        if (marks.has(chat.readMark)) return
        marks.add(chat.readMark)
        readMarks.set(kind + id, marks)
        void hive.openbot.markRead(id, chat.readMark).catch(() => {})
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
  }, [kind, id, chat])
  const groups = useMemo(() => groupChat(chat?.messages ?? []), [chat])
  const lastReset = groups.findLastIndex(group => group.separator)
  const isRoutine = (message: OpenBotMessage) => !!message.run || !!message.by && state.routines.some(r => r.name === message.by)
  return <div ref={history} className="openbot-history">
      {fresh && <button className="flow-button openbot-new" onClick={goBottom}>New messages ↓</button>}
      <div ref={content} className="openbot-history-content">
      {chat?.more && limit < 500 && <button className="flow-button openbot-earlier" disabled={loading} onClick={() => setLimit(n => Math.min(500, n + 60))}>Show earlier messages</button>}
      {error && <p role="alert" className="form-error">{error} <button className="flow-button" onClick={() => setRetry(n => n + 1)}>Try again</button></p>}
      {!chat && loading && <p className="flow-muted">Loading messages…</p>}
      {chat && !chat.messages.length && !hasPending && <p className="flow-muted openbot-empty">{kind === 'channel' ? 'Nothing asked yet.' : 'No messages yet.'}</p>}
      {groups.map((group, index) => group.separator ? <p key={group.messages[0]!.id} className="openbot-reset" title={new Date(group.messages[0]!.at).toLocaleString()} data-message={group.messages[0]!.id}>New chat</p> : <div key={group.messages[0]!.id} className={'openbot-chat-group' + (index < lastReset ? ' openbot-old' : '')} data-group={group.messages[0]!.id}>
        {(groups.slice(0, index).findLast(g => !g.separator)?.day !== group.day) && <p className="openbot-day">{dayLabel(group.messages[0]!.at, now)}</p>}
        {kind === 'channel' && group.messages[0]!.agentId && (index === 0 || groups[index - 1]?.messages[0]?.agentId !== group.messages[0]!.agentId || groups[index - 1]?.day !== group.day) && <div className="openbot-room-author"><OpenBotFace avatar={state.agents.find(a => a.id === group.messages[0]!.agentId)?.avatar}/>{state.agents.find(a => a.id === group.messages[0]!.agentId)?.name ?? group.messages[0]!.by ?? 'Agent'}</div>}
        {group.progress ? <ProgressMessages initialOpen={index === groups.length - 1 && working} count={group.messages.length}>
          {group.messages.map(message => <Message key={message.id} message={message} routine={isRoutine(message)} channel={kind === 'channel'}/>)}
        </ProgressMessages> : group.messages.map(message => <Message key={message.id} message={message} routine={isRoutine(message)} channel={kind === 'channel'}/>)}
      </div>)}
      {children}
      <div ref={bottom}/>
    </div></div>
}
