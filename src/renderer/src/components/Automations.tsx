import { LoadNote } from './LoadNote'
import { useEffect, useState } from 'react'
import { INBOX_PROVIDERS, nextRunAt, type Automation, type AutomationInput, type AutomationRun, type AutomationTrigger, type InboxProvider, type OpenBotState } from '@shared/contract'
import { hive } from '../api'
import { clock, DAYS, DEFAULT_TRIGGER, describeTrigger, newDraft, TEMPLATES, useAutomations } from '../state/automations'
import { report, run, useData } from '../state/data'
import { useInbox } from '../state/inbox'
import { showSession } from '../state/projects'
import { showView } from '../state/view'
import { AgentMark } from './AgentMark'
import { Choice, Toggle } from './Choice'
import { ask } from './Dialogs'
import { Icon } from './Icons'
import { ago } from '../state/time'
import { clearOpenBotReveal, useOpenBot, useOpenBotReveal } from '../state/openbot'
import { OpenBotFace } from './OpenBotFace'
import { nextRoutineRun, routineTimezone } from '../state/openbotRules'
import { openBotButtonLabel } from '../state/openbotActions'
import { ScrollArea } from './ScrollArea'
import { ServiceMark, serviceName } from './ServiceMark'

const when = (at: number) =>
  new Date(at).toLocaleString('en', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** `null` shows the list, and an id of null is an automation not saved yet. */
type Editing = { id: string | null; draft: AutomationInput } | null

export function Automations() {
  const { automations, runs, loaded, failure } = useAutomations()
  const { projects } = useData()
  const reveal = useOpenBotReveal(s => s.target)
  const [editing, setEditing] = useState<Editing>(null)
  const openbot = useOpenBot(!editing)
  useEffect(() => { if (reveal?.routineId != null) setEditing(null) }, [reveal])
  const toggle = (a: Automation, enabled: boolean) => {
    const { id, nextRunAt: _next, ...input } = a
    run(hive.automations.save(id, { ...input, enabled }))
  }
  return (
    <main className="view" aria-label="Automations">
      <header className="view-head">
        {editing && (
          <button className="back" onClick={() => setEditing(null)}>
            <Icon name="back" size={15} />
            Automations
          </button>
        )}
        <h1 title={editing?.draft.name}>{!editing ? 'Automations' : editing.id ? editing.draft.name : 'New automation'}</h1>
        <span className="spacer" />
        {!editing && !!projects.length && (
          <button onClick={() => setEditing({ id: null, draft: newDraft() })}>
            <Icon name="add" size={14} />
            New
          </button>
        )}
      </header>
      <ScrollArea className="view-scroll">
        <div className="view-column">
          {!loaded ? <LoadNote failure={failure} loading="Loading automations…" /> : !projects.length ? (
            <p className="view-lead">Add a project first. Automations run an agent in it.</p>
          ) : editing ? (
            <Editor key={editing.id ?? 'new'} id={editing.id} initial={editing.draft} done={() => setEditing(null)} />
          ) : (
            <>
              <p className="view-lead">Agents that start by themselves, at a time or when something new reaches your inbox. They run while Hive is open.</p>
              {!!automations.length && (
                <ul className="connections automations">
                  {automations.map((a) => {
                    const last = runs.find((r) => r.automationId === a.id)
                    const project = projects.find((p) => p.id === a.projectId)
                    return (
                      <li key={a.id} className={a.enabled ? '' : 'paused'}>
                        <div className="connection">
                          <AgentMark agent={a.agentId} size={17} />
                          <button
                            className="automation-name"
                            title={a.name}
                            onClick={() => {
                              const { id, nextRunAt: _next, ...draft } = a
                              setEditing({ id, draft })
                            }}
                          >
                            <strong>{a.name}</strong>
                            <small>
                              {describeTrigger(a.trigger)} · {project?.name ?? 'Project removed'}
                            </small>
                            {last && <small className={last.status}>{lastRun(last)}</small>}
                          </button>
                          <Toggle label={'Turn on ' + a.name} on={a.enabled} onChange={(on) => toggle(a, on)} />
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          )}
          {!editing && openbot.failure && <LoadNote failure={openbot.failure}/>}
          {!editing && <OpenBotRoutines state={openbot.state} loaded={openbot.loaded}/>}
          {!editing && loaded && !!projects.length && <>
            <h2 className="view-section">Start from an example</h2>
            <div className="templates">
              {TEMPLATES.map((t) => (
                <button key={t.name} onClick={() => setEditing({ id: null, draft: newDraft(t) })}>
                  <strong>{t.name}</strong>
                  <span>{t.about}</span>
                  <small>{describeTrigger(t.trigger)}</small>
                </button>
              ))}
            </div>
          </>}
        </div>
      </ScrollArea>
    </main>
  )
}

function OpenBotRoutines({ state, loaded }: { state: OpenBotState | null; loaded: boolean }) {
  const [now, setNow] = useState(Date.now)
  const reveal = useOpenBotReveal(s => s.target)
  const routines = state?.status === 'running' || state?.status === 'closed' ? state.routines : []
  useEffect(() => {
    if (!routines.length) return
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 30_000)
    return () => clearInterval(timer)
  }, [routines.length])
  useEffect(() => {
    if (!loaded || reveal?.routineId == null) return
    const row = document.getElementById('openbot-routine-' + reveal.routineId)
    if (row) {
      row.scrollIntoView({ block: 'nearest' })
      row.focus({ preventScroll: true })
      clearOpenBotReveal(reveal)
    } else if (state?.status === 'absent' || state?.status === 'unreadable') clearOpenBotReveal(reveal)
  }, [loaded, reveal, state])
  if (!routines.length) return null
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return <section className="openbot-routines">
    <header><h2 className="view-section">OpenBot routines</h2><button onClick={() => run(hive.openbot.open())}>{openBotButtonLabel(state?.status)}</button></header>
    {state?.status === 'closed' && <p className="view-note">OpenBot is closed. Its routines run only while it is open.</p>}
    <ul className="connections">
      {routines.map(routine => {
        const agent = state?.agents.find(a => a.id === routine.agentId)
        const next = nextRoutineRun(routine, now)
        const last = routine.lastRun
        const status = last && ({ queued: 'Queued', running: 'Running', 'needs-attention': 'Needs attention', succeeded: 'Succeeded', failed: 'Failed', interrupted: 'Interrupted', cancelled: 'Cancelled' })[last.status]
        const at = last && (last.endedAt ?? last.startedAt)
        const elapsed = at === null ? null : Math.max(0, Math.floor((now - at) / 60_000))
        const time = elapsed === null ? '' : elapsed < 1 ? 'just now' : elapsed < 60 ? elapsed + ' min ago' : elapsed < 1440 ? Math.floor(elapsed / 60) + ' h ago' : Math.floor(elapsed / 1440) + ' d ago'
        return <li key={routine.id} id={'openbot-routine-' + routine.id} tabIndex={-1} className="openbot-routine">
          <strong className="openbot-name"><OpenBotFace avatar={agent?.avatar}/><span>{routine.name}</span></strong>
          <small>{agent?.name ?? routine.agentName} · {routine.schedule}{routineTimezone(routine.timezone, localZone) ? ' · ' + routine.timezone : ''}</small>
          <small>{next.label}{next.at !== null ? ' · ' + when(next.at) : ''}</small>
          {last && <small className={last.status === 'failed' ? 'openbot-run-error' : ''}>{status} · {time}</small>}
          {last?.error && <p className="openbot-run-error">{last.error}</p>}
        </li>
      })}
    </ul>
  </section>
}

const lastRun = (r: AutomationRun) =>
  ({ started: 'Started', failed: 'Failed', skipped: 'Skipped' })[r.status] + ' ' + ago(r.startedAt) + (ago(r.startedAt) === 'now' ? '' : ' ago') + (r.note ? ' · ' + r.note : '')

type Kind = 'hour' | 'day' | 'weekday' | 'week' | 'inbox'
const KINDS = [
  { value: 'hour', label: 'Every hour' },
  { value: 'day', label: 'Every day' },
  { value: 'weekday', label: 'Weekdays' },
  { value: 'week', label: 'Every week' },
  { value: 'inbox', label: 'When the inbox gets' }
].map((k) => ({ ...k, icon: <Icon name={k.value === 'inbox' ? 'inbox' : 'clock'} size={14} /> }))

function When({ trigger, onChange }: { trigger: AutomationTrigger; onChange: (trigger: AutomationTrigger) => void }) {
  const base = trigger.kind === 'schedule' ? trigger : (DEFAULT_TRIGGER as Extract<AutomationTrigger, { kind: 'schedule' }>)
  return (
    <div className="field-row">
      <Choice
        label="When"
        value={trigger.kind === 'inbox' ? 'inbox' : trigger.every}
        options={KINDS}
        onChange={(v) => onChange(v === 'inbox' ? { kind: 'inbox', provider: null, item: null } : { ...base, every: v as Exclude<Kind, 'inbox'> })}
      />
      {trigger.kind === 'inbox' ? (
        <>
          <Choice
            label="What"
            value={trigger.item ?? 'any'}
            options={[{ value: 'any', label: 'Anything new' }, { value: 'issue', label: 'A new issue' }, { value: 'pull', label: 'A new pull request' }]}
            onChange={(v) => onChange({ ...trigger, item: v === 'any' ? null : (v as 'issue' | 'pull') })}
          />
          <Choice
            label="From"
            value={trigger.provider ?? 'any'}
            options={[
              { value: 'any', label: 'From anywhere' },
              ...INBOX_PROVIDERS.map((p) => ({ value: p, label: 'From ' + serviceName(p), icon: <ServiceMark provider={p} size={14} /> }))
            ]}
            onChange={(v) => onChange({ ...trigger, provider: v === 'any' ? null : (v as InboxProvider) })}
          />
        </>
      ) : trigger.every === 'hour' ? (
        <label>
          at minute
          <input
            type="number"
            min={0}
            max={59}
            required
            value={trigger.minute}
            onChange={(e) => onChange({ ...trigger, minute: Math.max(0, Math.min(59, Math.trunc(Number(e.target.value)) || 0)) })}
          />
        </label>
      ) : (
        <>
          {trigger.every === 'week' && (
            <Choice label="Day" value={String(trigger.day)} options={DAYS.map((label, i) => ({ value: String(i), label }))} onChange={(v) => onChange({ ...trigger, day: Number(v) })} />
          )}
          <label>
            at
            <input
              type="time"
              required
              value={clock(trigger.hour, trigger.minute)}
              onChange={(e) => {
                const [hour, minute] = e.target.value.split(':').map(Number)
                if (hour !== undefined && minute !== undefined) onChange({ ...trigger, hour, minute })
              }}
            />
          </label>
        </>
      )}
    </div>
  )
}

function Editor({ id, initial, done }: { id: string | null; initial: AutomationInput; done: () => void }) {
  const { projects, agents, settings, terminals } = useData()
  const connections = useInbox((s) => s.connections)
  const runs = useAutomations((s) => s.runs).filter((r) => r.automationId === id)
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (patch: Partial<AutomationInput>) => setDraft((d) => ({ ...d, ...patch }))
  const project = projects.find((p) => p.id === draft.projectId)
  const usable = agents.filter((a) => (a.binaryPath && settings.agents[a.id].enabled) || a.id === draft.agentId)
  const { trigger } = draft
  const deaf =
    trigger.kind === 'inbox' && !connections.some((c) => c.connected && (trigger.provider === null || c.provider === trigger.provider))
  const next = draft.enabled ? nextRunAt(trigger, Date.now()) : null
  const save = async (start: boolean) => {
    setBusy(true)
    setError('')
    try {
      const saved = await hive.automations.save(id, draft)
      done()
      if (start) {
        const r = await hive.automations.run(saved.id)
        if (r.worktreeId && r.terminalId) await showSession(r.worktreeId, r.terminalId)
      }
    } catch (e) {
      // After a save the editor is gone, and the failure belongs to the window.
      if (start) report(e)
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!id || !(await ask({ title: `Delete ${initial.name}?`, message: 'Terminals it opened stay.', submit: 'Delete', danger: true }))) return
    await hive.automations.remove(id)
    done()
  }
  return (
    <form
      className="editor-form"
      onSubmit={(e) => {
        e.preventDefault()
        void save(false)
      }}
    >
      <label>
        Name
        <input value={draft.name} required maxLength={100} autoFocus={!initial.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label>
        What the agent should do
        <textarea rows={7} required value={draft.prompt} onChange={(e) => set({ prompt: e.target.value })} />
      </label>
      <fieldset>
        <legend>When</legend>
        <When trigger={trigger} onChange={(trigger) => set({ trigger })} />
        {deaf ? (
          <p className="view-note">
            {trigger.kind === 'inbox' && trigger.provider ? serviceName(trigger.provider) + ' is' : 'Nothing is'}
            {trigger.kind === 'inbox' && trigger.provider ? ' not connected yet. ' : ' connected yet. '}
            <button type="button" className="link" onClick={() => showView('inbox')}>
              Open the inbox
            </button>
          </p>
        ) : (
          next && <p className="view-note">Next run {when(next)}</p>
        )}
      </fieldset>
      <fieldset>
        <legend>Where</legend>
        <div className="field-row">
          <Choice
            label="Agent"
            value={draft.agentId}
            options={usable.map((a) => ({ value: a.id, label: a.name, icon: <AgentMark agent={a.id} size={14} /> }))}
            onChange={(v) => set({ agentId: v as AutomationInput['agentId'] })}
          />
          <Choice
            label="Project"
            value={draft.projectId}
            options={projects.map((p) => ({ value: p.id, label: p.name, icon: <Icon name="folder" size={14} /> }))}
            onChange={(projectId) => set({ projectId, ...(projects.find((p) => p.id === projectId)?.isGitRepo ? {} : { place: 'checkout' }) })}
          />
          {project?.isGitRepo && (
            <Choice
              label="Place"
              value={draft.place}
              options={[
                { value: 'new-worktree', label: 'New worktree each time', icon: <Icon name="add" size={14} /> },
                { value: 'checkout', label: 'Main checkout', icon: <Icon name="branch" size={14} /> }
              ]}
              onChange={(v) => set({ place: v as AutomationInput['place'] })}
            />
          )}
        </div>
        <p className="view-note">
          {settings.agents[draft.agentId].permissions === 'full-access'
            ? 'This agent has full access, so it will not ask before running commands.'
            : 'The agent keeps its own permissions, so it may stop and wait for your answer.'}
        </p>
      </fieldset>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <footer>
        <button className="primary" disabled={busy}>
          Save
        </button>
        <button type="button" disabled={busy || !draft.name.trim() || !draft.prompt.trim()} onClick={() => void save(true)}>
          Save and run now
        </button>
        <span className="spacer" />
        {id && (
          <button type="button" className="danger" onClick={() => run(remove())}>
            Delete
          </button>
        )}
      </footer>
      {!!runs.length && (
        <section>
          <h2 className="view-section">Runs</h2>
          <ul className="connections">
            {runs.map((r) => (
              <li key={r.id}>
                <div className="connection">
                  <i className={'run-mark ' + r.status} />
                  <span>
                    <strong>{when(r.startedAt)}</strong>
                    <small>{[{ started: 'Started', failed: 'Failed', skipped: 'Skipped' }[r.status], r.note].filter(Boolean).join(' · ')}</small>
                  </span>
                  {terminals.some((t) => t.id === r.terminalId) && (
                    <button type="button" onClick={() => run(showSession(r.worktreeId!, r.terminalId!))}>
                      Open
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </form>
  )
}
