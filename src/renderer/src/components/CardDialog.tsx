import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { MAX_CARD_NOTES, MAX_CARD_TITLE, type Card, type CardInput } from '@shared/contract'
import { hive } from '../api'
import { startCard } from '../state/board'
import { canStart, cardInput, chooseWorker, inProject, workerOf } from '../state/boardRules'
import { run, useData } from '../state/data'
import { fittingHarnesses } from '../state/harnessRules'
import { useHarnesses } from '../state/harnesses'
import { AgentMark } from './AgentMark'
import { BotFace } from './BotFace'
import { Choice } from './Choice'
import { ask } from './Dialogs'
import { Icon } from './Icons'
import { ScrollArea } from './ScrollArea'
import { ServiceMark, serviceName } from './ServiceMark'

/** An id of null is a card not saved yet. */
export type Editing = { id: string | null; input: CardInput }

export function CardDialog({ editing, card, close, actions }: { editing: Editing; card: Card | undefined; close: () => void; actions: ReactNode }) {
  const { projects, agents, settings, terminals } = useData()
  const harnesses = useHarnesses(s => s.harnesses)
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  const ref = useRef<HTMLDialogElement>(null)
  const [initial] = useState(() => cardInput(editing.input))
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const asking = useRef(false)
  useLayoutEffect(() => {
    const box = ref.current!
    box.showModal()
    setDialog(box)
    // A card that has a title is opened to be read, or to add to it.
    if (!initial.title) box.querySelector<HTMLInputElement>('input')?.focus()
    else box.querySelector<HTMLTextAreaElement>('textarea')?.focus()
    return () => box.close()
  }, [])

  const set = (patch: Partial<CardInput>) => setDraft(d => ({ ...d, ...patch }))
  const changed = JSON.stringify(draft) !== JSON.stringify(initial)
  const project = projects.find(p => p.id === draft.projectId)
  const usable = agents.filter(a => (a.binaryPath && settings.agents[a.id].enabled) || a.id === draft.agentId)
  const claude = settings.agents.claude.enabled && agents.some(a => a.id === 'claude' && !!a.binaryPath)
  const fitting = fittingHarnesses(harnesses, draft.projectId, claude)
  const worker = workerOf(draft)
  const workers = [
    ...usable.map(a => ({ value: 'agent:' + a.id, label: a.name, icon: <AgentMark agent={a.id} size={14} /> })),
    ...fitting.map(h => ({ value: 'harness:' + h.id, label: h.name, icon: <BotFace face={h.face} size={16} /> }))
  ]
  if (!workers.some(w => w.value === worker))
    workers.push({ value: worker, label: harnesses.find(h => h.id === draft.harnessId)?.name ?? 'Bot removed', icon: <Icon name="bot" size={14} /> })
  // Its worktree and its agent are in that project.
  const settled = card !== undefined && card.startedAt !== null
  const startable = !card || (card.column !== 'done' && canStart(terminals.find(t => t.id === card.terminalId)))

  const leave = async () => {
    if (busy || asking.current) return
    if (changed) {
      asking.current = true
      const discard = await ask({ title: 'Discard your changes?', message: 'What you wrote in this card is not saved.', submit: 'Discard', danger: true })
      asking.current = false
      if (!discard) return
    }
    close()
  }
  const save = async (start: boolean) => {
    if (busy || !draft.title.trim()) return
    setBusy(true)
    setError('')
    try {
      const saved = card && !changed ? card : await hive.board.save(editing.id, draft)
      close()
      if (start) run(startCard(saved.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  return (
    <dialog ref={ref} className="board-dialog" aria-labelledby="board-dialog-title" onCancel={e => { e.preventDefault(); void leave() }}>
      <ScrollArea>
        <form
          onSubmit={e => { e.preventDefault(); void save(false) }}
          onKeyDown={e => {
            // As in every other message box of Hive that takes several lines.
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save(false) }
          }}
        >
          <h2 id="board-dialog-title">{card ? 'Card' : 'New card'}</h2>
          {draft.item && (
            <p className="board-item">
              <ServiceMark provider={draft.item.provider} size={13} />
              <button type="button" className="link" title={'Open in ' + serviceName(draft.item.provider)} onClick={() => run(hive.system.openExternal(draft.item!.url))}>{draft.item.key}</button>
              <span>{draft.item.title === draft.title ? 'Its description goes to the agent too.' : draft.item.title}</span>
            </p>
          )}
          <label>
            Title
            <input value={draft.title} required maxLength={MAX_CARD_TITLE} onChange={e => set({ title: e.target.value })} />
          </label>
          <label>
            Notes for the agent
            <textarea rows={6} value={draft.notes} maxLength={MAX_CARD_NOTES} placeholder="What it has to know, what to leave alone, how to tell that it works" onChange={e => set({ notes: e.target.value })} />
          </label>
          <div className="field-row">
            <Choice label="Agent" container={dialog} value={worker} options={workers} onChange={v => set(chooseWorker(v))} />
            <Choice label="Project" container={dialog} disabled={settled} value={draft.projectId}
              options={[...projects.map(p => ({ value: p.id, label: p.name, icon: <Icon name="folder" size={14} /> })), ...(project ? [] : [{ value: draft.projectId, label: 'Project removed' }])]}
              onChange={id => setDraft(d => inProject(d, projects.find(p => p.id === id)!, harnesses))} />
            {project?.isGitRepo && (
              <Choice label="Place" container={dialog} disabled={settled} value={draft.place} onChange={v => set({ place: v as CardInput['place'] })}
                options={[{ value: 'new-worktree', label: 'Own worktree', icon: <Icon name="branch" size={14} /> }, { value: 'checkout', label: 'Main checkout', icon: <Icon name="folder" size={14} /> }]} />
            )}
          </div>
          {actions}
          {error && <p className="dialog-error" role="alert">{error}</p>}
          <footer>
            <button type="button" disabled={busy} onClick={() => void leave()}>{card && !changed ? 'Close' : 'Cancel'}</button>
            {startable && <button type="button" className={card && !changed ? 'primary' : ''} disabled={busy || !draft.title.trim() || !project} onClick={() => void save(true)}>{changed || !card ? 'Save and start' : settled ? 'Start again' : 'Start'}</button>}
            {(!card || changed) && <button className="primary" disabled={busy || !draft.title.trim()}>{card ? 'Save' : 'Add card'}</button>}
          </footer>
        </form>
      </ScrollArea>
    </dialog>
  )
}
