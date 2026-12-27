import { useEffect, useRef, useState } from 'react'
import type { Harness, HarnessInput } from '@shared/contract'
import { hive } from '../api'
import { accountOptions } from '../state/accountRules'
import { useAccounts } from '../state/accounts'
import { useData } from '../state/data'
import { CHECK_FILES, findChecks, GOALS, guideDraft, guideSummary, presetOf, suggestedChecks, type Goal } from '../state/harnessGuide'
import { harnessesFor } from '../state/harnesses'
import { addTerminal } from '../state/layout'
import { selected } from '../state/projects'
import { showView } from '../state/view'
import { Choice } from './Choice'
import { Icon } from './Icons'
import { TeamLine } from './TeamLine'

const STEPS = ['What for', 'When it is done', 'Start']

/** From what the user wants to a harness at work, without knowing what a harness is. */
export function HarnessGuide({ leave, edit }: { leave: () => void; edit: (draft: HarnessInput) => void }) {
  const state = useData()
  const current = selected(state)
  const [step, setStep] = useState(0)
  const [goal, setGoal] = useState<Goal | null>(null)
  const [projectId, setProjectId] = useState<string | null>(() => state.projects.find(p => p.worktrees.some(w => w.id === current?.id))?.id ?? null)
  const [found, setFound] = useState<string[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [own, setOwn] = useState('')
  const [accountId, setAccountId] = useState<string | null>(null)
  const accounts = accountOptions(useAccounts(s => s.accounts), accountId)
  const [first, setFirst] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const title = useRef<HTMLHeadingElement>(null)
  const project = state.projects.find(p => p.id === projectId)
  // The one in view, when it is of this project.
  const worktree = projectId === null ? current : project?.worktrees.find(w => w.id === current?.id) ?? project?.worktrees[0]
  const folder = projectId === null ? undefined : worktree?.id

  useEffect(() => { title.current?.focus({ preventScroll: true }) }, [step])
  useEffect(() => {
    let active = true
    setFound(folder ? null : [])
    setChosen([])
    if (!folder || !goal) return
    void (async () => {
      const names = (await hive.files.list(folder, '')).filter(f => f.kind !== 'directory').map(f => f.name)
      const texts = Object.fromEntries(await Promise.all(CHECK_FILES.filter(name => names.includes(name)).map(async name => {
        const file = await hive.files.read(folder, name).catch(() => null)
        return [name, file?.kind === 'text' ? file.text : ''] as const
      })))
      return findChecks(names, texts)
    })().catch(() => []).then(checks => {
      if (!active) return
      setFound(checks)
      setChosen(suggestedChecks(checks, goal))
    })
    return () => { active = false }
  }, [folder, goal])

  const back = () => {
    if (busy) return
    setError('')
    if (step) setStep(step - 1)
    else leave()
  }
  const draft = goal && { ...guideDraft(goal, projectId, chosen, own), accountId }
  const canOpen = !!draft && !!worktree && harnessesFor(worktree.id, [{ ...draft, id: '' }], state).length > 0
  // Kept when opening fails, so that trying again does not make a second one.
  const saved = useRef<Harness | null>(null)
  const finish = async (open: boolean) => {
    if (busy || !draft) return
    setBusy(true)
    setError('')
    try {
      saved.current = await hive.harnesses.save(saved.current?.id ?? null, draft)
      if (open) {
        await addTerminal(worktree!.id, 'claude', { harnessId: saved.current.id, ...(first.trim() ? { prompt: first.trim() } : {}) })
        showView('work')
      }
      leave()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return <section className="harness-guide" aria-label="Harness guide" onKeyDown={e => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open], :popover-open:not([role=tooltip])')) return
    e.preventDefault()
    e.stopPropagation()
    back()
  }}>
    <ol className="harness-guide-steps" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
      {STEPS.map((name, i) => <li key={name} aria-current={i === step ? 'step' : undefined} className={i < step ? 'done' : undefined}>
        <span aria-hidden="true">{i < step ? <Icon name="check" size={12} /> : i + 1}</span>{name}
      </li>)}
    </ol>
    <div className="harness-guide-step" key={step}>
      {step === 0 && <>
        <h2 ref={title} tabIndex={-1}>What do you want an agent to do?</h2>
        <p>A harness is a role that you set up once. It tells Claude Code how to work, and what has to pass before it is done.</p>
        <div className="templates harness-goals">
          {GOALS.map(g => <button key={g.preset} aria-pressed={goal === g} onClick={() => { setGoal(g); setStep(1) }}>
            <strong>{g.title}{!!presetOf(g).members.length && <small>Team</small>}</strong><span>{g.detail}</span>
          </button>)}
        </div>
      </>}
      {step === 1 && goal && <>
        <h2 ref={title} tabIndex={-1}>When is it done?</h2>
        <p>Choose what has to pass. Hive runs it when files change, and sends the agent back when it fails.</p>
        <div className="harness-guide-field"><span>Project</span>
          <Choice label="Project" value={projectId ?? ''} options={[...state.projects.map(p => ({ value: p.id, label: p.name })), { value: '', label: 'Every project' }]} onChange={value => setProjectId(value || null)} />
        </div>
        <fieldset className="harness-guide-checks" aria-busy={found === null}>
          <legend>Checks</legend>
          {found === null ? <p className="view-note">Looking for them in {project?.name}…</p>
            : found.length ? found.map(check => <label key={check}><input type="checkbox" checked={chosen.includes(check)}
              onChange={e => setChosen(found.filter(c => c === check ? e.target.checked : chosen.includes(c)))} /><code>{check}</code></label>)
            : <p className="view-note">{project ? `No commands found in ${project.name}. ` : ''}Write your own, or go on without any.</p>}
          {!!found?.length && !goal.checked && <p className="view-note">Not needed for this one, so none is chosen.</p>}
        </fieldset>
        <label className="harness-guide-field"><span>Your own</span>
          <textarea className="harness-commands" spellCheck={false} rows={2} placeholder="One command per line" value={own} onChange={e => setOwn(e.target.value)} />
        </label>
        <footer><button className="primary" disabled={found === null} onClick={() => setStep(2)}>Continue</button><button onClick={back}>Back</button></footer>
      </>}
      {step === 2 && draft && goal && <>
        <h2 ref={title} tabIndex={-1}>{draft.name} is ready</h2>
        {!!draft.members.length && <TeamLine team={draft} />}
        <ol className="harness-guide-summary">{guideSummary(draft).map(line => <li key={line}>{line}</li>)}</ol>
        {!!accounts.length && <div className="harness-guide-field"><span>Account</span>
          <Choice label="Account" value={accountId ?? ''} options={accounts} onChange={id => setAccountId(id || null)} />
        </div>}
        <label className="harness-guide-field"><span>What should it do first?</span>
          <textarea rows={3} disabled={!canOpen} placeholder={`Such as: ${goal.example}`} value={first} onChange={e => setFirst(e.target.value)} />
          <small className="view-note">{canOpen ? `It starts in ${[...new Set([project?.name, worktree!.name])].filter(Boolean).join(', ')}. Leave it empty to write in its terminal.`
            : worktree ? 'Claude Code is not installed, or it is off in Settings. You can create the harness and open it later.' : 'Add a project to open it. You can create the harness now.'}</small>
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer>
          {canOpen && <button className="primary" disabled={busy} onClick={() => void finish(true)}>{first.trim() ? 'Create and send' : 'Create and open'}</button>}
          <button className={canOpen ? undefined : 'primary'} disabled={busy} onClick={() => void finish(false)}>{canOpen ? 'Only create' : 'Create'}</button>
          <button disabled={busy} onClick={() => edit(draft)}>Change details</button>
          <button disabled={busy} onClick={back}>Back</button>
        </footer>
        <p className="view-note">Later, open it from here or from the + menu of any worktree.</p>
      </>}
    </div>
  </section>
}
