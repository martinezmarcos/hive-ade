import { PullButton } from './PullRequests'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FileDiff, GitBranch, GitChange, ReviewChanges, ReviewComment, ReviewDraft, ReviewTarget } from '@shared/contract'
import { HiveError } from '@shared/contract'
import { hive } from '../api'
import { settingsWrites, run, useData, data } from '../state/data'
import { adoptTerminal, lastTerminal } from '../state/layout'
import { showSession } from '../state/projects'
import { defaultReviewTarget, locateComment, useReviewDelivery } from '../state/review'
import { terminalIdentity } from '../state/terminalIdentity'
import { AgentMark } from './AgentMark'
import { STATUS_LETTER } from '../state/git'
import { Tool } from './Icons'
import { FileMark } from './FileMark'
import { LoadNote } from './LoadNote'
import { ScrollArea } from './ScrollArea'
import { Picker } from './Picker'
import { ReviewEditor } from './ReviewEditor'

type Edit = ReviewComment
const message = (e: unknown) => e instanceof Error ? e.message : String(e)

function CommentBox({ comment, editing, save, cancel, edit, remove, onText }: {
  comment: ReviewComment; editing?: boolean; save: (text: string) => Promise<void>; cancel: () => void; edit: () => void; remove: () => Promise<void>; onText: (text: string) => void
}) {
  const text = comment.text
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (editing) requestAnimationFrame(() => input.current?.focus()) }, [editing])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit() {
    if (!text.trim() || busy) return
    setBusy(true)
    try { await save(text.trim()) } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  if (!editing) return <div className="review-comment">
    <p>{comment.text}</p><div className="review-comment-actions"><button onClick={edit}>Edit</button><button onClick={() => void remove().catch(e => setError(message(e)))}>Delete</button></div>
    {error && <p role="alert">{error}</p>}
  </div>
  return <form className="review-comment" onSubmit={e => { e.preventDefault(); void submit() }}>
    <textarea aria-label="Review comment" ref={input} value={text} onChange={e => onText(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); cancel() }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit() }
      }} placeholder="Write a comment…" />
    <div className="review-comment-actions"><button type="button" onClick={cancel}>Cancel</button><button className="primary" disabled={busy || !text.trim()}>Save comment</button></div>
    {error && <p role="alert">{error}</p>}
  </form>
}

function ReviewFile({ worktree, change, from, revision, comments, split, collapse, whitespace, missing, sinceLast, edit, setEdit }: {
  worktree: string; change: GitChange; from: string; revision: number; comments: ReviewComment[];
  split: boolean; collapse: boolean; whitespace: boolean; missing?: boolean; sinceLast: boolean; edit: Edit | null; setEdit: (edit: Edit | null) => void
}) {
  const [folded, setFolded] = useState(!missing && (change.status === 'deleted' || change.additions + change.deletions > 800))
  const [near, setNear] = useState(false)
  const [diff, setDiff] = useState<FileDiff | null>(null)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [height, setHeight] = useState(Math.max(90, Math.min(850, (change.additions + change.deletions + 8) * 19)))
  const section = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null)
  const active = !folded && (near || !!edit)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { rootMargin: '700px 0px' })
    observer.observe(section.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (missing || !near && !edit && !comments.length) return
    let live = true
    void hive.git.diff(worktree, change.path, { type: 'since', hash: from }).then(next => {
      if (!live) return
      setError('')
      setDiff(old => old && old.before === next.before && old.after === next.after && old.binary === next.binary ? old : next)
      if (next.binary && !diff) setFolded(true)
    }, e => live && setError(message(e)))
    return () => { live = false }
  }, [worktree, change.path, from, revision, near, attempt, missing, comments.length, !!edit])
  useLayoutEffect(() => {
    if (!active || !body.current) return
    const el = body.current
    const observer = new ResizeObserver(() => { if (el.offsetHeight > 0) setHeight(el.offsetHeight) })
    observer.observe(el)
    return () => observer.disconnect()
  }, [active])
  const box = (comment: ReviewComment) => <CommentBox key={comment.id + (edit?.id === comment.id ? ':edit' : '')}
    comment={edit?.id === comment.id ? edit : comment} onText={text => { if (edit) setEdit({ ...edit, text }) }} editing={edit?.id === comment.id} cancel={() => setEdit(null)} edit={() => setEdit(comment)}
    save={async text => { await hive.review.saveComment(worktree, { ...comment, text }); setEdit(null) }}
    remove={() => hive.review.removeComments(worktree, [comment.id])} />
  const all = edit && !comments.some(c => c.id === edit.id) ? [...comments, edit] : comments
  const outdated = all.filter(c => missing || diff && (diff.binary || !locateComment(c, diff[c.side])))
  const placed = all.filter(c => !outdated.includes(c))
  return <section className="review-file" ref={section} data-review-path={change.path}>
    <button className={'review-file-head ' + change.status} aria-expanded={!folded} onClick={() => setFolded(v => !v)}>
      <span aria-hidden>{folded ? '▸' : '▾'}</span><FileMark path={change.path} /><strong title={change.previousPath ? change.previousPath + " → " + change.path : change.path}>{change.previousPath && change.previousPath + " → "}{change.path}</strong>
      <b className="letter" title={change.status}>{STATUS_LETTER[change.status]}</b><span className="spacer" /><span className="review-add">+{change.additions}</span><span className="review-remove">−{change.deletions}</span>
      {!!comments.length && <small>{comments.length} {comments.length === 1 ? "comment" : "comments"}</small>}
    </button>
    {!folded && <>{active || missing ? <div ref={body}>
      {outdated.map(c => <div className="review-outdated" key={c.id}><small>{sinceLast && c.side === 'before' ? 'Not in this view' : 'Outdated'} · {c.side} lines {c.startLine}–{c.endLine}</small><pre>{c.quote}</pre>{box(c)}</div>)}
      {missing ? null : error ? <LoadNote failure={{ message: error, retry: () => retry(n => n + 1) }} /> : !diff ? <LoadNote loading="Loading diff…" /> : diff.binary ? <LoadNote loading="Binary file" /> :
        <ReviewEditor key={split ? 'split' : 'inline'} diff={diff} split={split} collapse={collapse} whitespace={whitespace}
          items={placed.map(comment => ({ comment, content: box(comment) }))}
          open={anchor => { if (!edit) setEdit({ ...anchor, id: crypto.randomUUID(), text: '' }) }} />}
    </div> : <div style={{ height }} aria-hidden />}</>}
  </section>
}

function SendDialog({ worktree, comments, close, sent }: {
  worktree: string; comments: ReviewComment[]; close: () => void; sent: (result: { terminalId: string; submitted: boolean }) => void
}) {
  const { agents, terminals, settings } = useData()
  const dialog = useRef<HTMLDialogElement>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const existing = terminals.filter(t => t.worktreeId === worktree && (t.agent || t.shellAgent) && t.exitCode === null)
  const choices = [
    ...existing.map(t => {
      const identity = terminalIdentity(t, agents), state = t.agent?.state ?? 'Shell agent'
      return { id: t.id, label: identity.title ?? identity.name, agent: identity.agent, state, disabled: !!t.agent && !['idle', 'done'].includes(t.agent.state), target: { terminalId: t.id } as ReviewTarget }
    }),
    ...agents.filter(a => a.binaryPath && settings.agents[a.id].enabled).map(a => ({ id: 'new:' + a.id, label: 'New ' + a.name, agent: a.id, state: '', disabled: false, target: { agentId: a.id } as ReviewTarget }))
  ]
  const [selected, setSelected] = useState(() => defaultReviewTarget(choices, lastTerminal(worktree)))
  const target = choices.find(c => c.id === selected)
  useLayoutEffect(() => { const el = dialog.current!; el.showModal(); return () => el.close() }, [])
  async function submit() {
    if (!target || target.disabled || busy) return
    setBusy(true); setError('')
    try { sent(await hive.review.send(worktree, target.target, note)) }
    catch (e) { setError(e instanceof HiveError && e.code === 'conflict' ? e.message : message(e)) }
    finally { setBusy(false) }
  }
  return <dialog className="review-send" ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) close() }} aria-label="Send review to agent">
    <form onSubmit={e => { e.preventDefault(); void submit() }}><ScrollArea>
      <h2>Send to agent</h2>
      <label>Optional note<textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Anything else the agent should know?" /></label>
      <h3>{comments.length} {comments.length === 1 ? "comment" : "comments"}</h3>
      <div className="review-send-comments">{comments.map(c => <div key={c.id}><small>{c.path} · {c.side} {c.startLine}–{c.endLine}</small><p>{c.text}</p></div>)}</div>
      <h3>Agent</h3>
      {choices.map(c => <label className="review-target" key={c.id}><input type="radio" name="agent" checked={selected === c.id} disabled={c.disabled || busy} onChange={() => setSelected(c.id)} /><AgentMark agent={c.agent} /><span title={c.label}>{c.label}</span><small>{c.state}{c.disabled ? ' · unavailable' : ''}</small></label>)}
      {!choices.length && <p>No agents available.</p>}
      {error && <p role="alert" className="review-remove">{error}</p>}
      </ScrollArea>
      <footer>{(target?.disabled || selected && !target) && <small role="status">{target ? target.label + " is " + target.state + "." : "The selected agent is unavailable."}</small>}<button type="button" disabled={busy} onClick={close}>Cancel</button><button className="primary" disabled={busy || !target || target.disabled || !comments.length}>Send</button></footer>
    </form>
  </dialog>
}

export function ReviewPane({ worktree }: { worktree: string }) {
  const [draft, setDraft] = useState<ReviewDraft | null>(null)
  const [changes, setChanges] = useState<ReviewChanges | null>(null)
  const [branches, setBranches] = useState<GitBranch[]>([])
  const [revision, setRevision] = useState(0)
  const [attempt, retry] = useState(0)
  const [error, setError] = useState('')
  const [draftError, setDraftError] = useState('')
  const [basePicker, setBasePicker] = useState(false)
  const [query, setQuery] = useState('')
  const [collapse, setCollapse] = useState(true)
  const [sinceLast, setSinceLast] = useState(false)
  const [sending, setSending] = useState(false)
  const result = useReviewDelivery(s => s.byWorktree[worktree])
  const [edits, setEdits] = useState<Record<string, Edit | null>>({})
  const list = useRef<HTMLDivElement>(null)
  const git = useData(s => s.settings.git)
  useEffect(() => {
    let live = true, turn = 0, draftTurn = 0
    const load = () => {
      const request = ++turn
      void Promise.all([hive.review.changes(worktree, { sinceLast }), hive.git.branches(worktree)]).then(([next, refs]) => {
        if (!live || request !== turn) return
        setChanges(next); setBranches(refs); setRevision(n => n + 1); setError('')
      }, e => {
        if (!live || request !== turn) return
        // Git drops those files after some weeks.
        if (sinceLast && e instanceof HiveError && e.code === 'not-found') { setSinceLast(false); run(Promise.reject(e)) }
        else setError(message(e))
      })
    }
    const off = [
      hive.on('git.changed', e => { if (e.worktreeId === worktree) load() }),
      hive.on('files.changed', e => { if (e.worktreeId === worktree) load() }),
      hive.on('review.changed', e => { if (e.worktreeId === worktree) { draftTurn++; setDraftError(''); setDraft(e.draft); load() } })
    ]
    const request = ++draftTurn
    void hive.review.get(worktree).then(next => { if (live && draftTurn === request) { setDraftError(''); setDraft(next) } }, e => { if (live && draftTurn === request) setDraftError(message(e)) })
    load()
    return () => { live = false; off.forEach(stop => stop()) }
  }, [worktree, attempt, sinceLast])
  const comments = draft?.comments ?? []
  const files = changes?.files ?? []
  const missing = [...new Set([...comments, ...Object.values(edits).filter(c => c !== null)].filter(c => !files.some(f => f.path === c.path)).map(c => c.path))]
  // They are not gone: the other view has them.
  const elsewhere = sinceLast ? comments.filter(c => missing.includes(c.path)).length : 0
  const jump = (path: string) => Array.from(list.current?.querySelectorAll<HTMLElement>('[data-review-path]') ?? []).find(el => el.dataset.reviewPath === path)?.scrollIntoView({ block: 'start' })
  async function ensureTerminal(id: string) {
    if (!data().terminals.some(t => t.id === id)) {
      const terminal = (await hive.terminals.list()).find(t => t.id === id)
      if (terminal) useData.setState(s => s.terminals.some(t => t.id === id) ? s : { terminals: [...s.terminals, terminal] })
    }
    adoptTerminal(worktree, id)
  }
  const show = (id: string) => run(ensureTerminal(id).then(() => showSession(worktree, id)))
  const file = (change: GitChange, gone = false) => <ReviewFile key={change.path} worktree={worktree} change={change} from={changes!.from}
    revision={revision} comments={comments.filter(c => c.path === change.path)} split={git.diffView === 'side-by-side'} collapse={collapse} whitespace={git.showWhitespace} missing={gone} sinceLast={sinceLast} edit={edits[change.path] ?? null} setEdit={edit => {
      if (edit && result?.submitted) useReviewDelivery.getState().clear(worktree)
      setEdits(old => ({ ...old, [change.path]: edit }))
    }} />
  return <div className="review">
    <header className="review-header">
      <button aria-expanded={basePicker} onClick={() => { setQuery(''); setBasePicker(v => !v) }}>Base: {draft?.base ?? (changes?.base ? 'Automatic (' + changes.base + ')' : 'Automatic')} ▾</button>
      <span>{sinceLast ? 'Since last review' : (changes?.commits ?? 0) + ' commits'} · {files.length} files</span>
      <span className="review-add">+{files.reduce((n, f) => n + f.additions, 0)}</span><span className="review-remove">−{files.reduce((n, f) => n + f.deletions, 0)}</span>
      <PullButton worktree={worktree} />
      <div className="review-options">
        {(draft?.lastSentAt || sinceLast) && <button aria-pressed={sinceLast} title={'Only what changed since the review sent ' + new Date(draft?.lastSentAt ?? Date.now()).toLocaleString()}
          onClick={() => { setChanges(null); setError(''); setSinceLast(v => !v) }}>Since last review</button>}
        <Tool icon="row" title="Inline / Side by side" aria-pressed={git.diffView === 'side-by-side'} onClick={() => run(settingsWrites.update({ git: { diffView: git.diffView === 'side-by-side' ? 'inline' : 'side-by-side' } }))} />
        <button aria-pressed={git.showWhitespace} title="Show whitespace" onClick={() => run(settingsWrites.update({ git: { showWhitespace: !git.showWhitespace } }))}>Whitespace</button>
        <Tool icon="collapse" title="Fold unchanged" aria-pressed={collapse} onClick={() => setCollapse(v => !v)} />
      </div>
      <span className="spacer" /><button className="primary" disabled={!comments.length} onClick={() => setSending(true)}>Send to agent{comments.length > 0 && ' (' + comments.length + ')'}</button>
    </header>
    {basePicker && <div className="review-base"><Picker autoFocus query={query} onQuery={setQuery} placeholder="Find base branch" empty="No branches"
      items={[{ name: 'Automatic', base: null }, ...branches.map(b => ({ name: b.name, base: b.name }))].filter(b => b.name.toLowerCase().includes(query.toLowerCase())).map(b => ({
        id: b.name, label: b.name, icon: null, run: () => { setBasePicker(false); run(hive.review.setBase(worktree, b.base)) }
      }))} /></div>}
    {result && <div className="notice" role="status"><span>{result.submitted ? 'Review sent.' : 'The review is in the message box. Press Enter to send it.'}</span><button onClick={() => show(result.terminalId)}>Show</button>
      {!result.submitted && !!comments.length && <button onClick={() => run(hive.review.removeComments(worktree, result.commentIds).then(() => useReviewDelivery.getState().clear(worktree)))}>Clear comments</button>}</div>}
    {(error || draftError) && <LoadNote failure={{ message: error || draftError, retry: () => retry(n => n + 1) }} />}
    {!changes || !draft ? <LoadNote loading="Reading review…" /> : <div className="review-body">
      <ScrollArea className="review-scroll" containerRef={list}>
        {!files.length && <div className="review-empty">Nothing has changed since {sinceLast ? 'the last review' : changes.base ?? 'the last commit'}.</div>}
        {files.map(f => file(f))}
        {elsewhere > 0 && <p className="review-missing">{elsewhere} {elsewhere === 1 ? 'comment is' : 'comments are'} on files that have not changed since the last review.</p>}
        {!sinceLast && !!missing.length && <h3 className="review-missing">Files no longer in the changes</h3>}
        {!sinceLast && missing.map(path => file({ path, previousPath: null, status: 'modified', additions: 0, deletions: 0 }, true))}
      </ScrollArea>
      <ScrollArea className="review-index" label="Changed files">{files.map(f => <button key={f.path} title={f.path} onClick={() => jump(f.path)}><FileMark path={f.path} /><span>{f.path}</span></button>)}</ScrollArea>
    </div>}
    {sending && <SendDialog worktree={worktree} comments={comments} close={() => setSending(false)} sent={next => {
      useReviewDelivery.getState().receive(worktree, { ...next, commentIds: comments.map(c => c.id) }); setSending(false)
      if (!next.submitted) show(next.terminalId)
      else run(ensureTerminal(next.terminalId))
    }} />}
  </div>
}
