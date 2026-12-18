import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HiveError, type OpenBotAgent, type OpenBotRequest, type OpenBotState } from '@shared/contract'
import { hive } from '../api'
import { run } from '../state/data'
import { useOpenBot, revealOpenBot } from '../state/openbot'
import { openBotAgents } from '../state/openbotRules'
import { Choice } from './Choice'
import { OpenBotFace } from './OpenBotFace'
import { answersComplete, approvalDetails, canAllow, openBotButtonLabel, openBotMessageNote, openBotMessageSetup, openBotQuestionNote, openBotSendNote, type Answers } from '../state/openbotActions'

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)
const openBot = () => run(hive.openbot.open())

function QuestionRequest({ agent, request }: { agent: OpenBotAgent; request: Extract<OpenBotRequest, { kind: 'question' }> }) {
  const [answers, setAnswers] = useState<Answers>({})
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  const instant = request.questions.length === 1 && request.questions[0]!.options !== null && !request.questions[0]!.multiple
  async function send(value: Answers) {
    if (sending.current || !agent.reachable || !answersComplete(request.questions, value)) return
    sending.current = true
    setWaiting(true); setError('')
    try { await hive.openbot.answer(agent.id, request.id, value) }
    catch (reason) {
      setError(messageOf(reason))
      if (!(reason instanceof HiveError && reason.code === 'conflict')) { sending.current = false; setWaiting(false) }
    }
  }
  return <section className="flow-question openbot-request">
    {request.questions.map(question => <fieldset key={question.id} disabled={waiting || !agent.reachable}>
      <legend>{[question.title, question.text].filter(Boolean).join(' · ')}</legend>
      {question.detail && <p>{question.detail}</p>}
      {question.options === null ? <textarea aria-label={question.text || question.title || 'Answer'} rows={2}
        value={answers[question.id]?.[0] ?? ''} onChange={e => setAnswers(old => ({ ...old, [question.id]: [e.target.value] }))}/>
        : <div className="flow-options">{question.options.map((option, i) => {
          const chosen = answers[question.id]?.includes(option.label) ?? false
          return <button key={i} type="button" className="flow-button" aria-pressed={chosen} onClick={() => {
            const previous = answers[question.id] ?? []
            const values = question.multiple ? chosen ? previous.filter(v => v !== option.label) : [...previous, option.label] : [option.label]
            const updated = { ...answers, [question.id]: values }
            setAnswers(updated)
            if (instant) void send(updated)
          }}><span>{option.label}{option.description && <small>{option.description}</small>}</span></button>
        })}</div>}
    </fieldset>)}
    {!instant && <button type="button" className="flow-button flow-primary" disabled={waiting || !agent.reachable || !answersComplete(request.questions, answers)} onClick={() => void send(answers)}>Send answer</button>}
    {waiting && !error && <p className="flow-muted" role="status">Waiting for OpenBot…</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>
}

function ApprovalRequest({ agent, request }: { agent: OpenBotAgent; request: Extract<OpenBotRequest, { kind: 'approval' }> }) {
  const shownAt = useRef(Infinity)
  const [armed, setArmed] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  useLayoutEffect(() => {
    shownAt.current = performance.now()
    const timer = setTimeout(() => setArmed(true), 600)
    return () => clearTimeout(timer)
  }, [])
  async function decide(decision: 'accept' | 'decline') {
    if (sending.current || !agent.reachable || (decision === 'accept' && !canAllow(shownAt.current, performance.now()))) return
    sending.current = true
    setWaiting(true); setError('')
    try { await hive.openbot.decide(agent.id, request.id, decision) }
    catch (reason) {
      setError(messageOf(reason))
      if (!(reason instanceof HiveError && reason.code === 'conflict')) { sending.current = false; setWaiting(false) }
    }
  }
  const details = approvalDetails(request)
  return <section className="flow-question openbot-request">
    <strong>{request.about === 'command' ? 'Command approval' : request.about === 'file-change' ? 'File change approval' : 'Permission approval'}</strong>
    {request.command !== null && <pre className="openbot-command" tabIndex={0} aria-label="Command">{request.command}</pre>}
    {!!details.length && <dl className="openbot-approval-details">
      {details.map(({ label, value }) => <Fragment key={label}>
        <dt>{label}</dt><dd>{Array.isArray(value) ? value.map((path, i) => <div key={i}>{path}</div>) : value}</dd>
      </Fragment>)}
    </dl>}
    <div className="flow-options">
      <button type="button" className="flow-button" disabled={waiting || !agent.reachable || !armed} onClick={() => void decide('accept')}>Allow</button>
      <button type="button" className="flow-button" disabled={waiting || !agent.reachable} onClick={() => void decide('decline')}>Decline</button>
    </div>
    {waiting && !error && <p className="flow-muted" role="status">Waiting for OpenBot…</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>
}

export function OpenBotRequests({ agent, status }: { agent: OpenBotAgent; status: OpenBotState['status'] | undefined }) {
  const note = openBotQuestionNote(agent, status)
  // Keep the question draft keyed by request identity, across snapshots.
  return <div className="flow-question">
    {agent.reachable && agent.requests.length ? agent.requests.map(request =>
      request.kind === 'question' ? <QuestionRequest key={request.id} agent={agent} request={request}/> :
      request.kind === 'approval' ? <ApprovalRequest key={JSON.stringify(request)} agent={agent} request={request}/> :
      <div key={request.id}><p>{agent.question || 'It needs you in OpenBot'}</p><button className="flow-button flow-primary" onClick={openBot}>Answer in OpenBot</button></div>
    ) : <>
      <p>{agent.question || 'It needs you in OpenBot'}</p>
      <div className="flow-options"><button className="flow-button flow-primary" onClick={openBot}>Answer in OpenBot</button></div>
      {note && <p className="flow-muted">{note}</p>}
    </>}
  </div>
}

export function OpenBotMessage({ agent, status }: { agent: OpenBotAgent; status: OpenBotState['status'] | undefined }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const sending = useRef(false)
  async function send() {
    if (sending.current || !agent.reachable || !text.trim()) return
    sending.current = true
    setBusy(true); setError(''); setSent(false)
    try { await hive.openbot.send(agent.id, text); setText(''); setSent(true) }
    catch (reason) { setError(messageOf(reason)) }
    finally { sending.current = false; setBusy(false) }
  }
  if (!agent.reachable) {
    const setup = openBotMessageSetup(agent, status)
    if (setup) return <section className="openbot-message">
      <strong>{setup.title}</strong>
      <p>{setup.instructions}</p>
      <small className="flow-muted">{setup.warning}</small>
      <small className="flow-muted">{setup.followup}</small>
    </section>
    const note = openBotMessageNote(agent, status)
    return note && <p className="flow-muted">{note}</p>
  }
  return <form className="openbot-message" onSubmit={e => { e.preventDefault(); void send() }}>
    <textarea rows={2} aria-label={'Message ' + agent.name} placeholder={'Message ' + agent.name} value={text} disabled={busy || !agent.reachable}
      onChange={e => { setText(e.target.value); setSent(false) }} onKeyDown={e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
      }}/>
    {agent.state === 'working' && <small className="flow-muted">Your message waits for it to finish.</small>}
    <button className="flow-button flow-primary" disabled={busy || !agent.reachable || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button>
    {sent && <p role="status">Message sent to {agent.name}.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </form>
}

export function SendToOpenBot({ draft }: { draft: string }) {
  const { state } = useOpenBot()
  const installedAgents = openBotAgents(state)
  const agents = installedAgents.filter(agent => agent.reachable)
  const [open, setOpen] = useState(false)
  return <>
    {!!installedAgents.length && <button className="flow-button openbot-send-button" onClick={() => setOpen(true)}>Send to OpenBot</button>}
    {open && <SendDialog agents={agents} status={state?.status} draft={draft} close={() => setOpen(false)}/>}
  </>
}
function SendDialog({ agents, status, draft, close }: { agents: OpenBotAgent[]; status: OpenBotState['status'] | undefined; draft: string; close: () => void }) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  const [agentId, setAgentId] = useState(agents[0]?.id ?? '')
  const firstAgentId = agents[0]?.id
  const selectedId = agentId || firstAgentId || ''
  useEffect(() => {
    if (!agentId && firstAgentId) setAgentId(firstAgentId)
  }, [agentId, firstAgentId])
  const note = openBotSendNote(status, agents.length)
  const [text, setText] = useState(draft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<OpenBotAgent | null>(null)
  const sending = useRef(false)
  const agent = agents.find(a => a.id === selectedId)
  useLayoutEffect(() => {
    if (!dialog) return
    dialog.showModal()
    return () => dialog.close()
  }, [dialog])
  async function send() {
    if (sending.current || !agent || !text.trim()) return
    sending.current = true
    setBusy(true); setError('')
    try { await hive.openbot.send(agent.id, text); setSent(agent) }
    catch (reason) { setError(messageOf(reason)) }
    finally { sending.current = false; setBusy(false) }
  }
  return <dialog ref={setDialog} className="openbot-send-dialog" aria-label="Send to OpenBot" onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <form onSubmit={e => { e.preventDefault(); void send() }}>
      <h2>Send to OpenBot</h2>
      {sent ? <p role="status" className="openbot-name"><OpenBotFace avatar={(agents.find(a => a.id === sent.id) ?? sent).avatar}/><span>Message sent to {(agents.find(a => a.id === sent.id) ?? sent).name}.</span></p> : note ? <p>{note}</p> : <>
        <div className="openbot-agent-picker"><span>Agent</span>
          <Choice label="Agent" value={selectedId} disabled={busy} container={dialog} onChange={setAgentId} options={[
            ...(!agent ? [{ value: selectedId, label: 'Agent unavailable' }] : []),
            ...agents.map(a => ({ value: a.id, label: a.name, icon: <OpenBotFace avatar={a.avatar}/> }))
          ]}/>
        </div>
        <label>Message<textarea rows={6} value={text} disabled={busy} onChange={e => setText(e.target.value)}/></label>
        {agent?.state === 'working' && <p>Your message waits for it to finish.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </>}
      <footer><button type="button" disabled={busy} onClick={close}>{sent ? 'Close' : 'Cancel'}</button>
        {sent ? <button type="button" className="primary" onClick={() => { close(); revealOpenBot({ agentId: sent.id, routineId: null }) }}>View in Flow</button>
          : note ? <button type="button" className="primary" disabled={busy} onClick={openBot}>{openBotButtonLabel(status)}</button>
          : <button className="primary" disabled={busy || !agent || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button>}
      </footer>
    </form>
  </dialog>
}
