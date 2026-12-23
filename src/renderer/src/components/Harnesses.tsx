import { useState } from 'react'
import { HARNESS_PRESETS, MAX_INSTRUCTIONS, type Harness, type HarnessInput } from '@shared/contract'
import { hive } from '../api'
import { useData } from '../state/data'
import { checkCount, draftChanged, harnessDraft } from '../state/harnessRules'
import { harnessesFor, useHarnesses } from '../state/harnesses'
import { addTerminal } from '../state/layout'
import { selected } from '../state/projects'
import { showView } from '../state/view'
import { AgentMark } from './AgentMark'
import { Choice, Toggle } from './Choice'
import { ask } from './Dialogs'
import { Icon } from './Icons'
import { LoadNote } from './LoadNote'
import { Menu } from './Menu'
import { ScrollArea } from './ScrollArea'

type Editing = { id: string | null; initial: HarnessInput }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)

export function Harnesses() {
  const { harnesses, loaded, failure } = useHarnesses()
  const state = useData()
  const worktree = selected(state)
  const available = harnessesFor(worktree?.id, harnesses, state)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [draft, setDraft] = useState<HarnessInput>(harnessDraft)
  const [presets, setPresets] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [asking, setAsking] = useState(false)
  const begin = (id: string | null, initial: HarnessInput) => {
    setError('')
    setEditing({ id, initial })
    setDraft(initial)
  }
  const back = async () => {
    if (busy || asking) return
    if (editing && draftChanged(editing.initial, draft)) {
      setAsking(true)
      const answer = await ask({ title: 'Discard changes?', message: 'Your edits will be lost.', submit: 'Discard edits', danger: true })
      setAsking(false)
      if (!answer) return
    }
    setEditing(null)
    setPresets(false)
    setError('')
  }
  const perform = async (task: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try { await task() } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  const remove = async (h: Harness) => {
    if (busy || asking) return
    setAsking(true)
    const answer = await ask({ title: 'Remove ' + h.name + '?', submit: 'Remove', danger: true })
    setAsking(false)
    if (answer) await perform(async () => { await hive.harnesses.remove(h.id) })
  }
  const choosing = !editing && (presets || !harnesses.length)
  const set = (patch: Partial<HarnessInput>) => setDraft(d => ({ ...d, ...patch }))
  return <main className="view harness-view" aria-label="Harnesses" onKeyDown={e => {
    // Escape is local navigation in this editor, like closing a picker.
    if ((editing || presets) && !e.defaultPrevented && !document.querySelector('dialog[open], :popover-open:not([role=tooltip])') && e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      void back()
    }
  }}>
    <header className="view-head">
      {(editing || presets) && <button className="back" onClick={() => void back()} disabled={busy}><Icon name="back" size={15} />Harnesses</button>}
      <h1 title={editing?.initial.name}>{editing ? editing.id ? editing.initial.name : 'New harness' : presets ? 'New harness' : 'Harnesses'}</h1>
      <span className="spacer" />
      {!editing && !choosing && <button onClick={() => { setPresets(true); setError('') }}><Icon name="add" size={14} />New harness</button>}
    </header>
    <ScrollArea className="view-scroll">
      <div className="view-column">
        {!loaded ? <LoadNote failure={failure} loading="Loading harnesses…" /> : editing ? (
          <form className="editor-form harness-form" aria-busy={busy} onSubmit={e => {
            e.preventDefault()
            void perform(async () => {
              await hive.harnesses.save(editing.id, draft)
              setEditing(null)
              setPresets(false)
            })
          }}>
            <label>Name<input autoFocus required value={draft.name} onChange={e => set({ name: e.target.value })} /></label>
            <label>Description<input value={draft.description} onChange={e => set({ description: e.target.value })} /></label>
            <fieldset><legend>Project</legend>
              <Choice label="Project" value={draft.projectId ?? ''} options={[
                { value: '', label: 'Every project' },
                ...state.projects.map(p => ({ value: p.id, label: p.name })),
                ...(draft.projectId && !state.projects.some(p => p.id === draft.projectId) ? [{ value: draft.projectId, label: 'Project removed' }] : [])
              ]} onChange={value => set({ projectId: value || null })} />
            </fieldset>
            <label>Instructions<textarea rows={12} required maxLength={MAX_INSTRUCTIONS} value={draft.instructions} onChange={e => set({ instructions: e.target.value })} />
              {draft.instructions.length >= MAX_INSTRUCTIONS * 0.9 && <small className="view-note">{draft.instructions.length} / {MAX_INSTRUCTIONS}</small>}
            </label>
            <label>Model<input list="harness-models" placeholder="The usual one" value={draft.model ?? ''} onChange={e => set({ model: e.target.value || null })} />
              <datalist id="harness-models">{['opus', 'sonnet', 'haiku', 'fable'].map(model => <option key={model} value={model} />)}</datalist>
            </label>
            <fieldset><legend>Can edit files</legend>
              <Toggle label="Can edit files" on={draft.canEdit} onChange={canEdit => set({ canEdit })} />
              {!draft.canEdit && <p className="view-note">It can still run commands, and those can write files.</p>}
            </fieldset>
            <label>Checks<textarea className="harness-commands" rows={4} value={draft.checks} onChange={e => set({ checks: e.target.value })} />
              <small className="view-note">One command per line. They run in the worktree when a turn changed files{!!checkCount(draft.checks) && draft.projectId === null && ', in every project you open it in'}.</small>
            </label>
            {!!checkCount(draft.checks) && <fieldset><legend>Retries</legend>
              <Choice label="Retries" value={String(draft.retries)} options={Array.from({ length: 6 }, (_, i) => ({ value: String(i), label: String(i) }))} onChange={value => set({ retries: Number(value) })} />
              {draft.retries === 0 && <p className="view-note">It only tells you.</p>}
            </fieldset>}
            {editing.id && <p className="view-note">Open agents keep the old version until they start again.</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <footer><button className="primary" disabled={busy || !draft.name.trim()}>{editing.id ? 'Save' : 'Create'}</button>
              <button type="button" disabled={busy} onClick={() => void back()}>Cancel</button></footer>
          </form>
        ) : choosing ? <>
          <h2 className="view-section">Start from a preset</h2>
          <div className="templates harness-presets">
            {HARNESS_PRESETS.map(p => <button key={p.id} onClick={() => begin(null, harnessDraft(p.input))}>
              <strong>{p.input.name}</strong><span>{p.input.description}</span>
            </button>)}
            <button onClick={() => begin(null, harnessDraft())}><strong>Start empty</strong></button>
          </div>
        </> : <>
          <ul className="connections harness-list">
            {harnesses.map(h => <li key={h.id}>
              <div className="connection">
                <AgentMark agent="claude" />
                <button className="automation-name" onClick={() => begin(h.id, harnessDraft(h))} disabled={busy}>
                  <strong>{h.name}</strong><small>{h.description}</small>
                  <small>{h.projectId === null ? 'Every project' : state.projects.find(p => p.id === h.projectId)?.name ?? 'Project removed'}
                    {!h.canEdit && ' · Read only'} · {checkCount(h.checks)} {checkCount(h.checks) === 1 ? 'check' : 'checks'}</small>
                </button>
                <button disabled={busy || !available.some(a => a.id === h.id)} title="Open in active worktree" onClick={() => void perform(async () => {
                  await addTerminal(worktree!.id, 'claude', { harnessId: h.id })
                  showView('work')
                })}>Open</button>
                <Menu title={'Actions for ' + h.name}>
                  <button disabled={busy} onClick={() => begin(h.id, harnessDraft(h))}>Edit</button>
                  <button disabled={busy} onClick={() => begin(null, harnessDraft(h, true))}>Duplicate</button>
                  <button disabled={busy} onClick={() => void remove(h)}>Remove</button>
                </Menu>
              </div>
            </li>)}
          </ul>
          {error && <p className="form-error" role="alert">{error}</p>}
        </>}
      </div>
    </ScrollArea>
  </main>
}
