import { useLayoutEffect, useRef, useState } from 'react'
import type { OpenBotAgent, OpenBotState } from '@shared/contract'
import { hive } from '../api'
import { run } from '../state/data'
import { guideMode } from '../state/openbotChat'

export function OpenBotGuide({ status, agent, agents, defaultAll = !agent }: { status: OpenBotState['status'] | undefined; agent?: OpenBotAgent; agents?: OpenBotAgent[]; defaultAll?: boolean }) {
  const [all, setAll] = useState(defaultAll)
  const [agentId, setAgentId] = useState(agents?.[0]?.id ?? '')
  const selected = agent ?? agents?.find(a => a.id === agentId) ?? agents?.[0]
  const mode = guideMode(status, false)
  if (mode === 'unavailable') return <p>No OpenBot agents are available.</p>
  return <section className="openbot-guide">
    {mode === 'permissions' && <>
      <strong>Turn on Local scripts</strong>
      {selected && <div className="openbot-guide-switch">
        <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>{agent ? "Only " + agent.name : "One agent"}</button>
        <button type="button" aria-pressed={all} onClick={() => setAll(true)}>All agents at once</button>
      </div>}
      {!all && agents && <label>Agent<select aria-label="Agent" value={selected?.id ?? ''} onChange={e => setAgentId(e.target.value)}>
        {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>}
    </>}
    <ol>
      <li><button type="button" className={defaultAll ? "primary" : "flow-button flow-primary"} onClick={() => run(hive.openbot.open())}>{mode === 'open' ? 'Open OpenBot' : 'Show OpenBot'}</button></li>
      {mode === 'permissions' && (all ? <>
        {/* By search, because the way there by hand starts at a picture without a name, and OpenBot has moved it before. */}
        <li>Press <strong>Ctrl+K</strong>, search for “Agent defaults” and choose it.</li>
        <li>Open Local scripts, then choose “Set all” and On.</li>
      </> : <>
        <li>Open the chat of {selected?.name}, then its settings in the side panel.</li>
        <li>Under Permissions, turn on Local scripts.</li>
      </>)}
    </ol>
    {mode === 'permissions' && <>
      <p className="openbot-guide-warning">Any program on this computer can then message these agents, run their routines and answer their approvals.</p>
      <small role="status">Waiting for Local scripts…</small>
    </>}
  </section>
}

let dismissed = false
export function OpenBotGuideCard({ state }: { state: OpenBotState }) {
  const [hidden, setHidden] = useState(dismissed)
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const guideFocused = useRef(false)
  const ready = state.agents.filter(agent => agent.reachable)
  useLayoutEffect(() => {
    if (!open) return
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [open])
  useLayoutEffect(() => {
    if (ready.length && guideFocused.current) {
      closeButton.current?.focus({ preventScroll: true })
      guideFocused.current = false
    }
  }, [ready.length])
  return <>
    {!hidden && state.status === 'running' && !ready.length && <section className="openbot-guide-card">
      <strong>Talk to your agents from Hive</strong>
      <p>Enable Local scripts in OpenBot to send messages and answer requests here.</p>
      <div className="openbot-guide-switch"><button className="flow-button flow-primary" onClick={() => setOpen(true)}>Set up</button>
        <button className="flow-button" onClick={() => { dismissed = true; setHidden(true) }}>Not now</button></div>
    </section>}
    {open && <dialog ref={dialog} className="openbot-send-dialog" aria-label="Set up OpenBot" onCancel={e => { e.preventDefault(); setOpen(false) }}>
      <div className="openbot-guide-dialog-body"><h2>Talk to your agents from Hive</h2>
      {ready.length ? <p role="status">Ready to message: {ready.map(agent => agent.name).join(', ')}</p> : <div onFocusCapture={() => { guideFocused.current = true }} onBlurCapture={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) guideFocused.current = false }}><OpenBotGuide status={state.status} agents={state.agents} defaultAll/></div>}
      <footer><button ref={closeButton} onClick={() => setOpen(false)}>Close</button></footer></div>
    </dialog>}
  </>
}
