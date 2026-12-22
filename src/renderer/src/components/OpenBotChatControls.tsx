import { useEffect, useId, useRef, useState } from 'react'
import type { OpenBotAgent, OpenBotModel } from '@shared/contract'
import { hive } from '../api'
import { modelGroups, newChatReason, type PendingMessage } from '../state/openbotChat'
import { AgentMark } from './AgentMark'

const efforts = [['', 'Same as now, if the model has it'], ['none', 'None'], ['minimal', 'Minimal'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']]
const providerName = (provider: string) => provider.charAt(0).toUpperCase() + provider.slice(1)

export function OpenBotChatControls({ agent, pending, queued }: { agent: OpenBotAgent; pending: PendingMessage[]; queued: boolean }) {
  const panelId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const resetButton = useRef<HTMLButtonElement>(null)
  const cancelReset = useRef<HTMLButtonElement>(null)
  const restoreResetFocus = useRef(false)
  const [open, setOpen] = useState(false)
  const [models, setModels] = useState<OpenBotModel[]>([])
  const [choice, setChoice] = useState<OpenBotModel>({ provider: agent.provider, model: agent.model })
  const [effort, setEffort] = useState(agent.effort)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [resetError, setResetError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const reason = newChatReason(agent, pending, queued)
  useEffect(() => {
    if (!open) return
    let live = true
    hive.openbot.models().then(value => { if (live) setModels(value) }, err => { if (live) setError(old => old || err.message) })
    return () => { live = false }
  }, [open])
  useEffect(() => {
    if (!agent.reachable) { panel.current?.hidePopover(); setConfirm(false) }
  }, [agent.reachable])
  useEffect(() => {
    if (confirm) cancelReset.current?.focus()
    else if (restoreResetFocus.current) {
      restoreResetFocus.current = false
      resetButton.current?.focus()
    }
  }, [confirm])
  function close() {
    panel.current?.hidePopover()
    trigger.current?.focus()
  }
  // Another model may not have the effort of this one, and OpenBot would refuse both.
  function choose(next: OpenBotModel) {
    setChoice(next)
    if (next.provider !== agent.provider || next.model !== agent.model) setEffort('')
  }
  async function change() {
    if (locked.current || !agent.reachable || !choice.model.trim()) return
    locked.current = true; setBusy(true); setError('')
    try { await hive.openbot.setModel(agent.id, { ...choice, effort: effort || null }); close() }
    catch (err) { setError((err as Error).message) }
    finally { locked.current = false; setBusy(false) }
  }
  async function reset() {
    if (locked.current || reason || !agent.reachable) return
    locked.current = true; setBusy(true); setResetError('')
    try { await hive.openbot.newChat(agent.id); setConfirm(false) }
    catch (err) { setResetError((err as Error).message) }
    finally { locked.current = false; setBusy(false) }
  }
  const groups = modelGroups(models, agent)
  const label = <>{agent.agent && <AgentMark agent={agent.agent} size={14}/>}<span>{agent.model || agent.provider}</span></>
  return <>
    {agent.reachable ? <button ref={trigger} className="flow-button openbot-model" aria-label={'Change model: ' + (agent.model || agent.provider)} aria-expanded={open} title={agent.provider + ' · ' + agent.model} popoverTarget={panelId}
      onClick={() => { if (!open) { setChoice({ provider: agent.provider, model: agent.model }); setEffort(agent.effort); setError('') } }}>{label}</button> : <small className="openbot-provider openbot-model" title={agent.provider + ' · ' + agent.model}>{label}</small>}
    <div ref={panel} id={panelId} popover="auto" className="openbot-model-panel" onToggle={e => { const shown = (e.nativeEvent as ToggleEvent).newState === 'open'; setOpen(shown)
      // The button that sent it was off meanwhile, and took the focus with it.
      if (!shown && document.activeElement === document.body) trigger.current?.focus()
      if (shown) {
        const box = trigger.current?.getBoundingClientRect()
        if (box && panel.current) {
          const height = panel.current.offsetHeight
          panel.current.style.left = Math.max(12, Math.min(box.left, innerWidth - panel.current.offsetWidth - 12)) + 'px'
          panel.current.style.top = Math.max(12, box.bottom + height + 8 <= innerHeight ? box.bottom + 8 : Math.min(box.top - height - 8, innerHeight - height - 12)) + 'px'
          panel.current.querySelector('select')?.focus()
        }
      }
    }}>
      <form onSubmit={e => { e.preventDefault(); void change() }}>
        <label>Model<select value={JSON.stringify([choice.provider, choice.model])} onChange={e => { const [provider, model] = JSON.parse(e.target.value); choose({ provider, model }) }}>
          {!groups.get(choice.provider)?.includes(choice.model) && <option value={JSON.stringify([choice.provider, choice.model])}>{choice.model || 'Other model'}</option>}
          {[...groups].map(([provider, list]) => <optgroup key={provider} label={providerName(provider)}>{list.map(model => <option key={model} value={JSON.stringify([provider, model])}>{model}{provider === agent.provider && model === agent.model ? ' (current)' : ''}</option>)}</optgroup>)}
        </select></label>
        <label>Another {providerName(agent.provider)} model<input value={choice.provider === agent.provider ? choice.model : ''} onChange={e => choose({ provider: agent.provider, model: e.target.value })}/></label>
        <label>Effort<select value={effort} onChange={e => setEffort(e.target.value)}>{!efforts.some(([id]) => id === effort) && <option value={effort}>{effort}</option>}{efforts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        {choice.provider !== agent.provider && <p>It moves to {providerName(choice.provider)}</p>}
        {agent.state === 'working' && <p>It takes effect after this.</p>}
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="openbot-compose-actions"><button type="button" className="flow-button" onClick={close}>Cancel</button><button className="flow-button flow-primary" disabled={busy || !agent.reachable || !choice.model.trim()}>Change</button></div>
      </form>
    </div>
    {agent.reachable && !confirm && <button ref={resetButton} className="flow-button" disabled={!!reason || busy} title={reason || 'Start a new chat'} onClick={() => { restoreResetFocus.current = true; setConfirm(true); setResetError('') }}>New chat</button>}
    {confirm && agent.reachable && <div className="openbot-reset-confirm">
      <p>{agent.name} will forget this chat. The messages stay here.</p>
      <button className="flow-button flow-primary" disabled={!!reason || busy} title={reason} onClick={() => void reset()}>Start new chat</button> <button ref={cancelReset} className="flow-button" disabled={busy} onClick={() => { setConfirm(false); setResetError('') }}>Cancel</button>
      {resetError && <p role="alert" className="form-error">{resetError}</p>}
    </div>}
  </>
}
