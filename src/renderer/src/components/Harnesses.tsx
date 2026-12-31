import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { useEffect, useRef, useState } from 'react'
import { BOT_AGENTS, HARNESS_PRESETS, MAX_CHECKS, MAX_DESCRIPTION, MAX_HARNESS_NAME, MAX_INSTRUCTIONS, MAX_MEMBERS, MAX_MEMBER_INSTRUCTIONS, MAX_MEMBER_NAME, type BotAgent, type Harness, type HarnessInput, type HarnessMember } from '@shared/contract'
import { hive } from '../api'
import { accountOptions, harnessAccounts } from '../state/accountRules'
import { useAccounts } from '../state/accounts'
import { useData } from '../state/data'
import { checkCount, copyMember, draftChanged, freshFace, linkError, linkMember, harnessDraft, isTeam, memberErrors, modelName, modelOptions, presetMembers, USUAL_MODELS, worksApart } from '../state/harnessRules'
import { agentReady, harnessesFor, openBot, placeForBot, useHarnesses } from '../state/harnesses'
import { addTerminal } from '../state/layout'
import { showView } from '../state/view'
import { Choice, Toggle } from './Choice'
import { ask } from './Dialogs'
import { AgentMark } from './AgentMark'
import { BotFace } from './BotFace'
import { FacePicker } from './FacePicker'
import { HarnessGuide } from './HarnessGuide'
import { Icon } from './Icons'
import { LoadNote } from './LoadNote'
import { Menu, openMenu } from './Menu'
import { ScrollArea } from './ScrollArea'
import { TeamLine } from './TeamLine'

type Editing = { id: string | null; initial: HarnessInput; team: boolean }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)

export function Harnesses() {
  const { harnesses, loaded, failure } = useHarnesses()
  const state = useData()
  const [chosenKind, setKind] = useState<'bots' | 'teams' | null>(null)
  // The one with something in it, until the user says.
  const teams = (chosenKind ?? (harnesses.length && harnesses.every(isTeam) ? 'teams' : 'bots')) === 'teams'
  const shown = harnesses.filter(h => isTeam(h) === teams)
  const kind = teams ? 'team' : 'bot'
  const [editing, setEditing] = useState<Editing | null>(null)
  const [draft, setDraft] = useState<HarnessInput>(harnessDraft)
  const [presets, setPresets] = useState(false)
  const [guide, setGuide] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [asking, setAsking] = useState(false)
  const [memberOpen, setMemberOpen] = useState<number | null>(null)
  const [validateMembers, setValidateMembers] = useState(false)
  const [models, setModels] = useState(USUAL_MODELS)
  const accounts = useAccounts(s => s.accounts)
  const activeId = accounts.find(a => a.provider === 'claude' && a.active)?.id
  const accountId = editing ? draft.accountId : null
  const accountList = accountOptions(accounts, draft.accountId, draft.agentId)
  // Each account has its own. The aliases are there when it cannot say, and they work.
  const modelsOf = editing ? draft.agentId : 'claude'
  useEffect(() => {
    let current = true
    const usual = modelsOf === 'claude' ? USUAL_MODELS : []
    setModels(usual)
    hive.harnesses.models(modelsOf, accountId ?? undefined).then(found => { if (current) setModels(found) }, () => { if (current) setModels(usual) })
    return () => { current = false }
  }, [modelsOf, accountId, activeId])
  const form = useRef<HTMLFormElement>(null)
  const focus = (selector: string) => requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(selector)?.focus())
  const closeMember = () => {
    focus(`[data-member-row="${memberOpen}"]`)
    setMemberOpen(null)
  }
  const addMember = (member: HarnessMember) => {
    const index = draft.members.length
    set({ members: [...draft.members, member] })
    setMemberOpen(index)
    focus(`[data-member-name="${index}"]`)
  }
  const removeMember = (index: number) => {
    set({ members: draft.members.filter((_, i) => i !== index) })
    setMemberOpen(null)
    focus(draft.members.length > 1 ? `[data-member-row="${Math.min(index, draft.members.length - 2)}"]` : '[data-add-member]')
  }
  const updateMember = (index: number, patch: Partial<HarnessMember>) =>
    set({ members: draft.members.map((member, i) => i === index ? { ...member, ...patch } : member) })
  const begin = (id: string | null, initial: HarnessInput, team = isTeam(initial)) => {
    setError('')
    setGuide(false)
    setEditing({ id, initial, team })
    setDraft(harnessDraft(initial))
    setMemberOpen(null)
    setValidateMembers(false)
  }
  const duplicate = (h: Harness) => begin(null, { ...harnessDraft(h, true), face: freshFace(harnesses) })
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
    setGuide(false)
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
  const ready = agentReady(state)
  const codex = draft.agentId === 'codex'
  const openCode = draft.agentId === 'opencode'
  const claude = draft.agentId === 'claude'
  const agentName = (id: BotAgent) => state.agents.find(a => a.id === id)?.name ?? id
  const agentChoices = BOT_AGENTS.filter(id => id === 'claude' || id === draft.agentId || ready(id))
  const choosing = !editing && (presets || !shown.length)
  const set = (patch: Partial<HarnessInput>) => setDraft(d => ({ ...d, ...patch }))
  return <main className="view harness-view" aria-label="Bots" onKeyDown={e => {
    // Escape is local navigation in this editor, like closing a picker.
    if ((editing || presets) && !e.defaultPrevented && !document.querySelector('dialog[open], :popover-open:not([role=tooltip])') && e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (memberOpen !== null) closeMember()
      else void back()
    }
  }}>
    <header className="view-head">
      {(editing || presets || guide) && <button className="back" onClick={() => void back()} disabled={busy}><Icon name="back" size={15} />{teams ? 'Teams' : 'Bots'}</button>}
      <h1 title={editing?.initial.name}>{editing ? editing.id ? editing.initial.name : editing.team ? 'New team' : 'New bot' : guide ? 'Set up a bot or a team' : presets ? 'New ' + kind : 'Bots'}</h1>
      {!editing && !presets && !guide && loaded && <SegmentedControl className="segments" aria-label="What to show" value={teams ? 'teams' : 'bots'} onValueChange={value => { if (value) setKind(value as 'bots' | 'teams'); setError('') }}>
        <SegmentedControlIndicator className="segment-mark" />
        <SegmentedControlItem value="bots">Bots</SegmentedControlItem><SegmentedControlItem value="teams">Teams</SegmentedControlItem>
      </SegmentedControl>}
      <span className="spacer" />
      {!editing && !choosing && !guide && <button onClick={() => { setGuide(true); setError('') }}>Guide me</button>}
      {!editing && !choosing && !guide && <button onClick={() => { setPresets(true); setError('') }}><Icon name="add" size={14} />New {kind}</button>}
    </header>
    <ScrollArea className="view-scroll">
      <div className="view-column">
        {!loaded ? <LoadNote failure={failure} loading="Loading bots…" /> : editing ? (
          <form ref={form} className="editor-form harness-form" aria-busy={busy} onSubmit={e => {
            e.preventDefault()
            setValidateMembers(true)
            const invalid = draft.members.findIndex((_, i) => Object.values(memberErrors(draft.members, i)).some(Boolean))
            if (invalid !== -1) {
              setMemberOpen(invalid)
              focus(`[data-member-edit="${invalid}"] [aria-invalid="true"]`)
              return
            }
            if (editing.team && !draft.members.length) {
              setError('Add at least one member to the team.')
              focus('[data-add-member]')
              return
            }
            void perform(async () => {
              await hive.harnesses.save(editing.id, draft)
              setEditing(null)
              setPresets(false)
              setKind(editing.team ? 'teams' : 'bots')
            })
          }}>
            <FacePicker face={draft.face} onChange={face => set({ face })} />
            <label>Name<input autoFocus required maxLength={MAX_HARNESS_NAME} value={draft.name} onChange={e => set({ name: e.target.value })} /></label>
            <label>Description<input maxLength={MAX_DESCRIPTION} value={draft.description} onChange={e => set({ description: e.target.value })} /></label>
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
            {!editing.team && agentChoices.length > 1 && <fieldset><legend>Agent</legend>
              <Choice label="Agent" value={draft.agentId} options={agentChoices.map(id => ({ value: id, label: agentName(id), icon: <AgentMark agent={id} size={14} /> }))}
                onChange={id => {
                  // Some fields go away with it. The form keeps its height, or the page would jump under the pointer.
                  if (form.current) form.current.style.minHeight = `${form.current.offsetHeight}px`
                  // Each agent has its own models.
                  set({ agentId: id as BotAgent, accountId: null, model: null, ...(id === 'claude' ? {} : { checks: '', connectors: true }) })
                }} />
              {codex && <p className="view-note">It uses the model and the connectors of your Codex. Checks are only for Claude Code.</p>}
              {openCode && <p className="view-note">It uses the connectors of your OpenCode. Checks are only for Claude Code.</p>}
            </fieldset>}
            {!!accountList.length && <fieldset><legend>Account</legend>
              <Choice label="Account" value={draft.accountId ?? ''} options={accountList} onChange={id => set({ accountId: id || null })} />
              {!!draft.members.length && <p className="view-note">The members written here work with it too. Your bots keep their own.</p>}
            </fieldset>}
            {!codex && <fieldset><legend>Model</legend>
              <Choice label="Model" value={draft.model ?? ''} options={modelOptions(models, draft.model, 'The usual one')} onChange={model => set({ model: model || null })} />
              {openCode && <p className="view-note">{models.length ? 'From the providers you connected in OpenCode.' : 'Connect a provider in OpenCode with /connect to choose one here.'}{editing.id && ' A conversation keeps the model it began with.'}</p>}
            </fieldset>}
            <fieldset><legend>Can edit files</legend>
              <Toggle label="Can edit files" on={draft.canEdit} onChange={canEdit => set({ canEdit })} />
              {!draft.canEdit && <p className="view-note">{codex ? 'Codex keeps its commands from writing files too.' : 'It can still run commands, and those can write files.'}</p>}
            </fieldset>
            {claude && <fieldset><legend>Use my connectors</legend>
              <Toggle label="Use my connectors" on={draft.connectors} onChange={connectors => set({ connectors })} />
              <p className="view-note">Your MCP servers, such as Gmail or a browser. Turn them off for work that only needs the code: it starts sooner and spends fewer tokens.</p>
            </fieldset>}
            {editing.team && <fieldset className="harness-team"><legend>Team</legend>
              <p className="view-note">{'What you set above is for the lead. It talks with you, calls the others when it helps, and can do everything itself.'}</p>
              {!draft.canEdit && !!draft.members.length && <p className="view-note">The members written here cannot edit, because the lead cannot. Your bots that work beside it keep their own limits.</p>}
              {!!draft.members.length && <div className="harness-tree">
              <div className="harness-lead"><BotFace face={draft.face} size={20} /><strong>{draft.name.trim() || 'New team'}</strong><span className="harness-tags"><span className="lead">Lead</span><span>{draft.model ? modelName(models, draft.model) : 'Usual model'}</span>{!draft.canEdit && <span>Read only</span>}</span></div>
              {draft.members.map((member, index) => {
                const errors = validateMembers ? memberErrors(draft.members, index) : null
                const expanded = memberOpen === index
                const bot = member.botId === null ? undefined : harnesses.find(h => h.id === member.botId)
                const apart = !!bot && worksApart(bot, draft, activeId)
                const { model: usedModel, canEdit: mayEdit } = bot ?? member
                const login = bot && (bot.accountId ? harnessAccounts(accounts, bot)[0]!.label : undefined)
                return <div className="harness-member" key={index}>
                  <button type="button" className="harness-member-row" data-member-row={index} aria-expanded={expanded}
                    onClick={() => setMemberOpen(expanded ? null : index)}>
                    {bot && <BotFace face={bot.face} size={20} />}
                    <span className="harness-member-text"><strong>{bot?.name ?? (member.name || 'New member')}</strong>{!expanded && <small>{member.description}</small>}
                      {!expanded && errors && Object.values(errors).some(Boolean) && <small className="form-error">Needs attention</small>}
                    </span>
                    <span className="harness-tags">{bot && bot.agentId !== 'claude' && <span><AgentMark agent={bot.agentId} size={12} />{agentName(bot.agentId)}</span>}{(!bot || bot.agentId === 'claude' || usedModel) && <span>{usedModel ? modelName(models, usedModel) : apart ? 'Usual model' : 'Lead’s model'}</span>}{login && <span>{login}</span>}{(!mayEdit || (!draft.canEdit && !apart)) && <span>Read only</span>}</span>
                    <Icon name="down" size={13} />
                  </button>
                  {expanded && <div className="harness-member-edit" data-member-edit={index}>
                    {member.botId !== null && <p className="view-note">{!bot ? 'This bot was removed. Take it out of the team.' : `One of your bots. ${apart ? 'It works in a pane of its own, with its own account.' : 'It works inside the lead.'} What you change in ${bot.name} changes here too.`}</p>}
                    {member.botId === null && <label>Name<input data-member-name={index} maxLength={MAX_MEMBER_NAME} value={member.name} aria-invalid={!!errors?.name} aria-describedby={errors?.name ? `member-${index}-name-error` : undefined}
                      onChange={e => updateMember(index, { name: e.target.value })} />
                      {errors?.name && <small id={`member-${index}-name-error`} className="form-error">{errors.name}</small>}
                    </label>}
                    <label>When to call it<input {...(member.botId !== null ? { 'data-member-name': index } : {})} maxLength={MAX_DESCRIPTION} value={member.description} aria-invalid={!!errors?.description} aria-describedby={errors?.description ? `member-${index}-description-error` : undefined}
                      onChange={e => updateMember(index, { description: e.target.value })} />
                      {errors?.description && <small id={`member-${index}-description-error`} className="form-error">{errors.description}</small>}
                    </label>
                    {member.botId === null && <><label>Instructions<textarea rows={6} maxLength={MAX_MEMBER_INSTRUCTIONS} value={member.instructions}
                      aria-invalid={!!errors?.instructions} aria-describedby={errors?.instructions ? `member-${index}-instructions-error` : undefined} onChange={e => updateMember(index, { instructions: e.target.value })} />
                      {member.instructions.length >= MAX_MEMBER_INSTRUCTIONS * 0.9 && <small className="view-note">{member.instructions.length} / {MAX_MEMBER_INSTRUCTIONS}</small>}
                      {errors?.instructions && <small id={`member-${index}-instructions-error`} className="form-error">{errors.instructions}</small>}
                    </label>
                    <div className="harness-member-pair"><div className="harness-member-field"><span>Model</span>
                      <Choice label="Model" value={member.model ?? ''} options={modelOptions(models, member.model, 'The lead’s')} onChange={model => updateMember(index, { model: model || null })} />
                    </div>
                    <div className="harness-member-field"><span>Can edit files</span>
                      <Toggle label="Can edit files" on={member.canEdit} onChange={canEdit => updateMember(index, { canEdit })} />
                    </div></div></>}
                    <div className="harness-member-actions"><button type="button" onClick={closeMember}>Close</button>
                      <button type="button" className="harness-member-remove" onClick={() => removeMember(index)}>Remove {member.name.trim() || 'member'}</button></div>
                  </div>}
                </div>
              })}
              </div>}
              <button type="button" data-add-member className="harness-add-member" disabled={draft.members.length >= MAX_MEMBERS || busy}
                title={draft.members.length >= MAX_MEMBERS ? `A team can have up to ${MAX_MEMBERS} members.` : undefined}
                onClick={e => openMenu(e, <>
                  <button type="button" onClick={() => addMember(copyMember())}>Write one here</button>
                  {harnesses.some(h => !isTeam(h)) && <><hr /><div className="harness-menu-heading">Your bots</div></>}
                  {harnesses.filter(h => !isTeam(h) && h.id !== editing.id).map(h => <button type="button" key={h.id} disabled={!!linkError(h, draft)}
                    title={linkError(h, draft)} onClick={() => addMember(linkMember(h))}><BotFace face={h.face} size={16} />{h.name}</button>)}
                  {!!presetMembers(harnesses, draft.name.trim()).length && <><hr /><div className="harness-menu-heading">Presets</div></>}
                  {presetMembers(harnesses, draft.name.trim()).map(p => <button type="button" key={p.name} onClick={() => addMember(copyMember(p))}>{p.name}</button>)}
                </>)}><Icon name="add" size={14} />Add member</button>
              {draft.members.length >= MAX_MEMBERS && <p className="view-note">A team can have up to {MAX_MEMBERS} members.</p>}
            </fieldset>}
            {claude && <label>Checks<textarea className="harness-commands" spellCheck={false} rows={4} maxLength={MAX_CHECKS} value={draft.checks} onChange={e => set({ checks: e.target.value })} />
              <small className="view-note">One command per line. They run in the worktree when a turn changed files{!!checkCount(draft.checks) && draft.projectId === null && ', in every project you open it in'}.{!!checkCount(draft.checks) && draft.canEdit && draft.members.some(m => m.canEdit) && ' They also run when a member that edits is done.'}</small>
            </label>}
            {!!checkCount(draft.checks) && <fieldset><legend>Retries</legend>
              <Choice label="Retries" value={String(draft.retries)} options={Array.from({ length: 6 }, (_, i) => ({ value: String(i), label: String(i) }))} onChange={value => set({ retries: Number(value) })} />
              {draft.retries === 0 && <p className="view-note">It only tells you.</p>}
            </fieldset>}
            {editing.id && <p className="view-note">Open agents keep the old version until they start again.</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <footer><button className="primary" disabled={busy || !draft.name.trim()}>{editing.id ? 'Save' : 'Create'}</button>
              <button type="button" disabled={busy} onClick={() => void back()}>Cancel</button></footer>
          </form>
        ) : guide ? <HarnessGuide leave={() => { setGuide(false); setPresets(false) }} edit={initial => begin(null, initial)} /> : choosing ? <>
          <section className="harness-welcome">
            <div><strong>{teams ? 'Several bots, one goal' : 'One agent, one focus'}</strong>
              <p>{teams ? 'A lead talks with you and gives work to the others. ' : 'It keeps its role, its face and its conversation. '}Say what you want done, and Hive prepares it for you.</p></div>
            <button className="primary" onClick={() => setGuide(true)}>Guide me</button>
          </section>
          <section aria-label="Presets">
            <div className="templates harness-presets">
              {HARNESS_PRESETS.filter(p => isTeam(p.input) === teams).map(p => <button key={p.id} onClick={() => begin(null, harnessDraft(p.input))}>
                <strong><BotFace face={p.input.face} size={22} />{p.input.name}</strong><span>{p.input.description}</span>
                {teams && <TeamLine team={p.input} />}
              </button>)}
              <button onClick={() => begin(null, { ...harnessDraft(), face: freshFace(harnesses) }, teams)}><strong>Start empty</strong></button>
            </div>
          </section>
        </> : <>
          <ul className="connections harness-list">
            {shown.map(h => {
              const place = placeForBot(h)
              const usable = !!harnessesFor(place ?? undefined, [h], state).length
              return <li key={h.id}>
              <div className="connection">
                <BotFace face={h.face} size={30} />
                <button className="automation-name" onClick={() => begin(h.id, harnessDraft(h))} disabled={busy}>
                  <strong>{h.name}</strong><small>{h.description}</small>
                  <small>{h.projectId === null ? 'Every project' : state.projects.find(p => p.id === h.projectId)?.name ?? 'Project removed'}
                    {h.agentId !== 'claude' && <> · <AgentMark agent={h.agentId} size={12} /> {agentName(h.agentId)}</>}{h.accountId && ' · ' + harnessAccounts(accounts, h)[0]!.label}{h.model && ' · ' + modelName(models, h.model)}{!h.canEdit && ' · Read only'}{!h.connectors && ' · No connectors'}{!!checkCount(h.checks) && ` · ${checkCount(h.checks)} ${checkCount(h.checks) === 1 ? 'check' : 'checks'}`}</small>
                  {!!h.members.length && <TeamLine team={h} />}
                </button>
                <button disabled={busy || !usable} title={usable ? 'Continue where you left it' : !place ? 'Add a project to open it.'
                  : `${agentName(h.agentId)} is not installed${h.agentId === 'opencode' ? ' in version 2 or newer' : ''}, or it is off in Settings.`} onClick={() => void perform(() => openBot(h))}>Open</button>
                <button disabled={busy} aria-label={`Duplicate ${kind} ${h.name}`} onClick={() => duplicate(h)}>Duplicate</button>
                <Menu title={'Actions for ' + h.name}>
                  <button disabled={busy || !usable} onClick={() => void perform(async () => {
                    await addTerminal(place!, h.agentId, { harnessId: h.id })
                    showView('work')
                  })}>New conversation</button>
                  <button disabled={busy} onClick={() => begin(h.id, harnessDraft(h))}>Edit</button>
                  <button disabled={busy} onClick={() => duplicate(h)}>Duplicate</button>
                  <button disabled={busy} onClick={() => void remove(h)}>Remove</button>
                </Menu>
              </div>
            </li>
            })}
          </ul>
          {error && <p className="form-error" role="alert">{error}</p>}
        </>}
      </div>
    </ScrollArea>
  </main>
}
