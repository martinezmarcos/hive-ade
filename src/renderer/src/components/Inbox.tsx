import { LoadNote } from './LoadNote'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { InboxConnection, InboxDetail, InboxItem, InboxProvider } from '@shared/contract'
import { hive } from '../api'
import { run, useData } from '../state/data'
import { projectFor, promptFor, startWork, useInbox } from '../state/inbox'
import { cardFromItem, useBoard } from '../state/board'
import { showView } from '../state/view'
import { AgentMark } from './AgentMark'
import { SendToOpenBot } from './OpenBotActions'
import { inboxDraft } from '../state/openbotActions'
import { Choice } from './Choice'
import { Icon, Tool } from './Icons'
import { openMenu } from './Menu'
import { Prose } from './Prose'
import { ScrollArea } from './ScrollArea'
import { ServiceMark, serviceName } from './ServiceMark'

import { ago } from '../state/time'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const REASONS: Record<InboxItem['reason'], string> = { review: 'Review requested', assigned: 'Assigned to you', author: 'Opened by you' }

const FILTERS = { all: 'All', unread: 'Unread', review: 'Reviews', issues: 'Issues' }
type Filter = keyof typeof FILTERS
const passes: Record<Filter, (i: InboxItem) => boolean> = {
  all: () => true,
  unread: (i) => i.unread,
  review: (i) => i.reason === 'review',
  issues: (i) => i.kind === 'issue'
}

export function Inbox() {
  const { items, connections, refreshing, loaded, failure } = useInbox()
  const [filter, setFilter] = useState<Filter>('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const [managing, setManaging] = useState(false)
  // An item being read stays in the list, even when reading it takes it out of the filter.
  const shown = items.filter((i) => passes[filter](i) || i.id === openId)
  const open = items.find((i) => i.id === openId)
  const connected = connections.filter((c) => c.connected)
  const problems = connected.filter((c) => c.error)
  const connecting = managing || (loaded && !connected.length)
  useEffect(() => {
    if (open?.unread) run(hive.inbox.markRead([open.id]))
  }, [open?.id, open?.updatedAt])
  return (
    <main className="view" aria-label="Inbox">
      <header className="view-head">
        <h1>Inbox</h1>
        {!connecting && (
          <SegmentedControl className="segments" aria-label="Show" value={filter} onValueChange={(v) => v && setFilter(v as Filter)}>
            <SegmentedControlIndicator className="segment-mark" />
            {(Object.keys(FILTERS) as Filter[]).map((f) => (
              <SegmentedControlItem key={f} value={f}>
                {FILTERS[f]}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        )}
        <span className="spacer" />
        {!!connected.length && (
          <>
            <Tool icon="refresh" title="Refresh" className={refreshing ? 'busy' : ''} disabled={refreshing} onClick={() => run(hive.inbox.refresh())} />
            <Tool icon="plug" title="Connections" aria-pressed={connecting} onClick={() => setManaging(!managing)} />
          </>
        )}
      </header>
      {!loaded ? <LoadNote failure={failure} loading="Loading inbox…" /> : connecting ? (
        <Connections connections={connections} />
      ) : (
        <div className="view-body">
          <ScrollArea className="inbox-list">
            {problems.map((c) => (
              <button key={c.provider} className="inbox-problem" onClick={() => setManaging(true)}>
                <ServiceMark provider={c.provider} />
                <span>{c.error}</span>
              </button>
            ))}
            {shown.map((item) => (
              <button
                key={item.id}
                title={[item.title, item.key, item.place].join(' · ')}
                className={'inbox-row' + (item.unread ? ' unread' : '')}
                aria-current={item.id === openId}
                onClick={() => setOpenId(item.id)}
                onContextMenu={(e) => openMenu(e, <button disabled={!item.unread} onClick={() => run(hive.inbox.markRead([item.id]))}>Mark as read</button>)}
              >
                <ServiceMark provider={item.provider} />
                <span className="inbox-text">
                  <strong>{item.title}</strong>
                  <small>
                    {item.key} · {item.place}
                    {item.reason === 'review' && ' · Review'}
                    {item.draft && ' · Draft'}
                  </small>
                </span>
                <time dateTime={new Date(item.updatedAt).toISOString()}>{ago(item.updatedAt)}</time>
              </button>
            ))}
            {!shown.length && (
              <p className="view-note">
                {refreshing && !items.length ? 'Loading…' : items.length ? 'Nothing here with this filter.' : 'Nothing is assigned to you. New work appears here.'}
              </p>
            )}
          </ScrollArea>
          {open ? <Detail key={open.id} item={open} /> : <p className="view-note inbox-none">{items.length ? 'Choose an item to read it.' : ''}</p>}
        </div>
      )}
    </main>
  )
}

function Detail({ item }: { item: InboxItem }) {
  const [attempt, retry] = useState(0)
  const [detail, setDetail] = useState<InboxDetail | null>(null)
  const [error, setError] = useState('')
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [starting, setStarting] = useState(false)
  useEffect(() => {
    let live = true
    setError('')
    hive.inbox.detail(item.id).then(
      (d) => live && setDetail(d),
      (e) => live && setError(messageOf(e))
    )
    return () => {
      live = false
    }
  }, [item.id, item.updatedAt, attempt])
  const send = async () => {
    setSending(true)
    setError('')
    try {
      await hive.inbox.comment(item.id, comment)
      setComment('')
      setDetail(await hive.inbox.detail(item.id))
    } catch (e) {
      setError(messageOf(e))
    }
    setSending(false)
  }
  return (
    <ScrollArea className="inbox-detail">
      <article>
        <p className="inbox-meta">
          <ServiceMark provider={item.provider} size={13} />
          {item.key} · {item.place} · {item.state}
          {item.draft && ' · Draft'} · {REASONS[item.reason]}
        </p>
        <h2>{item.title}</h2>
        {!!item.labels.length && (
          <p className="labels">
            {item.labels.map((l) => (
              <span key={l}>{l}</span>
            ))}
          </p>
        )}
        <div className="inbox-actions">
          <button className="primary" aria-expanded={starting} onClick={() => setStarting(!starting)}>
            Start work
          </button>
          <AddToBoard item={item} />
          <SendToOpenBot draft={inboxDraft(item)}/>
          <button onClick={() => run(hive.system.openExternal(item.url))}>
            <Icon name="link" size={14} />
            Open in {serviceName(item.provider)}
          </button>
        </div>
        {starting && <StartWork item={item} description={detail?.body ?? ''} ready={!!detail || !!error} />}
        {detail ? <Prose text={detail.body || 'No description.'} /> : !error && <p className="view-note">Loading…</p>}
        {detail && (
          <section className="comments" aria-label="Comments">
            {detail.moreComments && <p className="view-note">Earlier comments are in {serviceName(item.provider)}.</p>}
            {detail.comments.map((c) => (
              <div key={c.id}>
                <p>
                  <strong>{c.author || 'Unknown'}</strong> <time dateTime={new Date(c.createdAt).toISOString()}>{ago(c.createdAt)}</time>
                </p>
                <Prose text={c.body} />
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void send()
              }}
            >
              <textarea
                aria-label="Comment"
                placeholder={'Comment in ' + serviceName(item.provider)}
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <button disabled={sending || !comment.trim()}>{sending ? 'Sending…' : 'Comment'}</button>
            </form>
          </section>
        )}
        {error && !detail && <LoadNote failure={{ message: error, retry: () => retry(n => n + 1) }} />}
        {error && detail && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </article>
    </ScrollArea>
  )
}

function AddToBoard({ item }: { item: InboxItem }) {
  const known = useBoard((s) => s.cards.some((c) => c.item?.id === item.id))
  const ready = useBoard((s) => s.loaded)
  const projects = useData((s) => s.projects.length)
  const [busy, setBusy] = useState(false)
  if (known) return <button onClick={() => showView('board')}><Icon name="board" size={14} />On the board</button>
  return (
    <button disabled={busy || !ready || !projects} onClick={() => {
      setBusy(true)
      run(hive.board.save(null, cardFromItem(item)).finally(() => setBusy(false)))
    }}>
      <Icon name="board" size={14} />
      Add to board
    </button>
  )
}

const NEW = 'new'
function StartWork({ item, description, ready }: { item: InboxItem; description: string; ready: boolean }) {
  const { projects, agents, settings } = useData()
  const usable = agents.filter((a) => a.binaryPath && settings.agents[a.id].enabled)
  const [projectId, setProjectId] = useState(() => projectFor(item)?.id ?? '')
  const project = projects.find((p) => p.id === projectId)
  const [place, setPlace] = useState(NEW)
  const [agentId, setAgentId] = useState(() => usable.find((a) => a.id === settings.agents.default)?.id ?? usable[0]?.id)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const places = useMemo(
    () => [
      ...(project?.isGitRepo ? [{ value: NEW, label: 'New worktree', icon: <Icon name="add" size={14} /> }] : []),
      ...(project?.worktrees ?? []).map((w) => ({ value: w.id, label: w.name, icon: <Icon name="branch" size={14} /> }))
    ],
    [project]
  )
  const where = places.some((p) => p.value === place) ? place : (places[0]?.value ?? '')
  if (!project) return <p className="view-note">Add a project first.</p>
  if (!agentId) return <p className="view-note">Install an agent first: Claude Code, Codex, Antigravity or OpenCode.</p>
  return (
    <form
      className="start-work"
      onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        setError('')
        startWork(item, { project, agentId, worktreeId: where === NEW ? null : where, prompt: promptFor(item, description, note) }).catch((e) => {
          setError(messageOf(e))
          setBusy(false)
        })
      }}
    >
      <div>
        <Choice label="Project" value={project.id} options={projects.map((p) => ({ value: p.id, label: p.name, icon: <Icon name="folder" size={14} /> }))} onChange={setProjectId} />
        <Choice label="Worktree" value={where} options={places} onChange={setPlace} />
        <Choice
          label="Agent"
          value={agentId}
          options={usable.map((a) => ({ value: a.id, label: a.name, icon: <AgentMark agent={a.id} size={14} /> }))}
          onChange={(v) => setAgentId(v as typeof agentId)}
        />
      </div>
      <textarea aria-label="Instructions" placeholder="Add instructions (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      <button className="primary" disabled={busy || !ready}>
        {busy ? 'Starting…' : ready ? 'Start' : 'Loading…'}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}

type Guide = { about: string; fields: ('site' | 'email' | 'token')[]; site?: string; scopes?: string; tokens?: (site: string) => string }
const GUIDES: Record<InboxProvider, Guide> = {
  github: { about: 'Uses the login of the GitHub CLI (gh). Nothing to paste.', fields: [] },
  linear: { about: 'Issues assigned to you.', fields: ['token'], scopes: 'A personal API key.', tokens: () => 'https://linear.app/settings/account/security' },
  jira: {
    about: 'Issues assigned to you in Jira Cloud.', fields: ['site', 'email', 'token'], site: 'your-team.atlassian.net', scopes: 'An API token without scopes.',
    tokens: () => 'https://id.atlassian.com/manage-profile/security/api-tokens'
  },
  gitlab: {
    about: 'Issues and merge requests, on gitlab.com or your own server.', fields: ['site', 'token'], site: 'gitlab.com', scopes: 'A token with the api scope.',
    tokens: (site) => `https://${site.replace(/^https?:\/\//, '') || 'gitlab.com'}/-/user_settings/personal_access_tokens`
  },
  azure: {
    about: 'Work items and pull requests to review.', fields: ['site', 'token'], site: 'dev.azure.com/your-organization', scopes: 'A token with Code (read) and Work Items (read and write).',
    tokens: (site) => (/^(https:\/\/)?dev\.azure\.com\/[\w-]+/.test(site) ? `https://${site.replace(/^https:\/\//, '').split('/').slice(0, 2).join('/')}/_usersettings/tokens` : 'https://dev.azure.com')
  }
}
const FIELD = { site: 'Address', email: 'Email', token: 'Token' }

function Connections({ connections }: { connections: InboxConnection[] }) {
  return (
    <ScrollArea className="view-scroll">
      <div className="view-column">
        <p className="view-lead">Connect the places where work is assigned to you. Hive checks them every three minutes while it is open.</p>
        <ul className="connections">
          {connections.map((c) => (
            <Connection key={c.provider} connection={c} />
          ))}
        </ul>
      </div>
    </ScrollArea>
  )
}
function Connection({ connection: c }: { connection: InboxConnection }) {
  const guide = GUIDES[c.provider]
  const [open, setOpen] = useState(false)
  const [site, setSite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const act = async (task: Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await task
      setOpen(false)
    } catch (e) {
      setError(messageOf(e))
    }
    setBusy(false)
  }
  let button: ReactNode
  if (c.connected) button = <button disabled={busy} onClick={() => void act(hive.inbox.disconnect(c.provider))}>Disconnect</button>
  else if (!guide.fields.length) button = <button disabled={busy} onClick={() => void act(hive.inbox.connect(c.provider, {}))}>{busy ? 'Connecting…' : 'Connect'}</button>
  else button = <button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Cancel' : 'Connect'}</button>
  return (
    <li>
      <div className="connection">
        <ServiceMark provider={c.provider} size={18} />
        <span>
          <strong>{serviceName(c.provider)}</strong>
          <small>{c.connected ? [c.account, c.site].filter(Boolean).join(' · ') : guide.about}</small>
        </span>
        {button}
      </div>
      {c.connected && !c.remembered && <p className="view-note">This system has no keyring, so the token is kept only until you close Hive.</p>}
      {c.error && <p className="form-error">{c.error}</p>}
      {open && !c.connected && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void act(hive.inbox.connect(c.provider, Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>))
          }}
        >
          {guide.fields.map((f, i) => (
            <label key={f}>
              {FIELD[f]}
              <input
                name={f}
                autoFocus={!i}
                type={f === 'token' ? 'password' : f === 'email' ? 'email' : 'text'}
                autoComplete="off"
                spellCheck={false}
                placeholder={f === 'site' ? guide.site : undefined}
                required={f !== 'site' || c.provider !== 'gitlab'}
                onChange={f === 'site' ? (e) => setSite(e.target.value.trim()) : undefined}
              />
            </label>
          ))}
          <p className="view-note">
            {guide.scopes}{' '}
            <button type="button" className="link" onClick={() => run(hive.system.openExternal(guide.tokens!(site)))}>
              Create one
            </button>
          </p>
          <button className="primary" disabled={busy}>
            {busy ? 'Checking…' : 'Connect'}
          </button>
        </form>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}
