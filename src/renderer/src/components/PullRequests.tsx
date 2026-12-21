import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { HiveError, type MergeMethod, type PullDetail, type PullInput, type PullRequest, type Worktree } from '@shared/contract'
import { hive } from '../api'
import { run, useData } from '../state/data'
import { useGit, watchGit } from '../state/git'
import { rememberPull, usePulls } from '../state/pulls'
import { branchPull, mergeQuestion, mergeReason, methodLabel, needsPullPolling, pullButton, uncommittedCount } from '../state/pullRules'
import { removeTree } from '../state/projects'
import { ask } from './Dialogs'

type Request = { kind: 'create'; tree: Worktree; branch: string } | { kind: 'detail'; pull: PullRequest }
const useRequest = create<{ request: Request | null }>(() => ({ request: null }))
const close = () => useRequest.setState({ request: null })
export const showPull = (pull: PullRequest) => useRequest.setState({ request: { kind: 'detail', pull } })
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const lastMethod = new Map<string, MergeMethod>()

export function PullButton({ worktree, source = false }: { worktree: string; source?: boolean }) {
  const tree = useData(s => s.projects.flatMap(p => p.worktrees).find(w => w.id === worktree))
  const status = useGit(s => s[worktree]?.status)
  const state = usePulls(s => s.state)
  const failure = usePulls(s => s.failure)
  useEffect(() => source ? undefined : watchGit(worktree), [worktree, source])
  if (!tree || !status?.branch) return null
  const pull = branchPull(state?.pulls ?? [], tree.projectId, status.branch)
  const waiting = !pull && (state?.updatedAt == null || !!failure)
  return <button className={source ? 'source-review' : 'pull-trigger'} disabled={waiting && !failure}
    title={waiting ? failure?.message ?? 'Reading pull requests…' : undefined}
    onClick={() => {
      if (pull) showPull(pull)
      else if (failure) failure.retry()
      else useRequest.setState({ request: { kind: 'create', tree, branch: status.branch! } })
    }}>{waiting ? failure ? 'Retry pull requests' : 'Reading pull requests…' : pullButton(pull)}</button>
}

export function PullDialogs() {
  const request = useRequest(s => s.request)
  return request && <PullDialog key={request.kind === 'create' ? request.tree.id : request.pull.projectId + ':' + request.pull.number} request={request} />
}

function PullDialog({ request }: { request: Request }) {
  const ref = useRef<HTMLDialogElement>(null)
  const locked = useRef(false)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog className="pull-dialog" ref={ref} aria-labelledby="pull-dialog-title"
    onCancel={e => { e.preventDefault(); if (!locked.current) close() }}>
    {request.kind === 'create' ? <CreatePull tree={request.tree} branch={request.branch} locked={locked} /> : <PullPanel pull={request.pull} locked={locked} />}
  </dialog>
}

function CreatePull({ tree, branch, locked }: { tree: Worktree; branch: string; locked: React.RefObject<boolean> }) {
  const [input, setInput] = useState<PullInput | null>(null)
  const [bases, setBases] = useState<string[]>([])
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [busy, setBusy] = useState(false)
  const status = useGit(s => s[tree.id]?.status)
  const statusError = useGit(s => s[tree.id]?.error)
  useEffect(() => watchGit(tree.id), [tree.id])
  useEffect(() => {
    let live = true
    void Promise.all([hive.pulls.suggest(tree.id), hive.git.branches(tree.id)]).then(([suggestion, branches]) => {
      if (!live) return
      setInput(suggestion)
      setBases([...new Set(branches.filter(b => b.isRemote).map(b => b.name.replace(/^origin\//, '')))])
      setError('')
    }, e => { if (live) setError(message(e)) })
    return () => { live = false }
  }, [tree.id, attempt])
  const count = status ? uncommittedCount(status) : 0
  const current = status?.branch === branch && !statusError
  async function submit() {
    if (!input?.title.trim() || !current || locked.current) return
    locked.current = true
    setBusy(true); setError('')
    try {
      const pull = await hive.pulls.create(tree.id, input)
      rememberPull(pull)
      showPull(pull)
    } catch (e) { setError(message(e)) }
    finally { locked.current = false; setBusy(false) }
  }
  return <form onSubmit={e => { e.preventDefault(); void submit() }}>
    <h2 id="pull-dialog-title">Create pull request</h2>
    <p>Branch {branch} will be published with its commits.</p>
    {count > 0 && <p>{count} uncommitted {count === 1 ? 'file stays' : 'files stay'} out of the pull request.</p>}
    {!current && <p role="alert">{statusError || 'The current branch must be ' + branch + '.'}</p>}
    {error && <p role="alert">{error}</p>}
    {input ? <fieldset disabled={busy}>
      <label>Title<input required value={input.title} onChange={e => setInput({ ...input, title: e.target.value })} /></label>
      <label>Body<textarea rows={6} value={input.body} onChange={e => setInput({ ...input, body: e.target.value })} /></label>
      <label>Base<select value={input.base ?? ''} onChange={e => setInput({ ...input, base: e.target.value || null })}>
        <option value="">Repository default</option>
        {[...new Set([...bases, ...(input.base ? [input.base] : [])])].map(base => <option key={base}>{base}</option>)}
      </select></label>
      <label className="pull-draft"><input type="checkbox" checked={input.draft} onChange={e => setInput({ ...input, draft: e.target.checked })} />Draft</label>
    </fieldset> : !error && <p role="status">Preparing pull request…</p>}
    <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
      {!input && error && <button type="button" onClick={() => retry(n => n + 1)}>Retry</button>}
      <button className="primary" disabled={!input?.title.trim() || !current || busy}>{busy ? 'Creating pull request…' : 'Create pull request'}</button>
    </footer>
  </form>
}

function PullPanel({ pull, locked }: { pull: PullRequest; locked: React.RefObject<boolean> }) {
  const [detail, setDetail] = useState<PullDetail | null>(null)
  const [method, setMethod] = useState<MergeMethod>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [merged, setMerged] = useState(false)
  const [readError, setReadError] = useState('')
  const [attempt, retry] = useState(0)
  const trees = useData(s => s.projects.find(p => p.id === pull.projectId)?.worktrees)
  const tree = trees?.find(w => !w.isPrimary && w.branch === pull.branch)
  useEffect(() => {
    if (merged) return
    let live = true
    let generation = 0
    let polling = false
    let timer: ReturnType<typeof setTimeout>
    function schedule() {
      clearTimeout(timer)
      if (!document.hidden) timer = setTimeout(read, 15_000)
    }
    async function read() {
      clearTimeout(timer)
      if (document.hidden) return
      const turn = ++generation
      try {
        const next = await hive.pulls.detail(pull.projectId, pull.number)
        if (!live || turn !== generation) return
        setDetail(next)
        setReadError('')
        setMethod(old => old && next.methods.includes(old) ? old : next.methods.find(m => m === lastMethod.get(pull.projectId)) ?? next.methods[0])
        polling = needsPullPolling(next)
        if (polling) schedule()
      } catch (e) {
        if (!live || turn !== generation) return
        setReadError(message(e))
        if (polling) schedule()
      }
    }
    const off = hive.on('pulls.changed', () => void read())
    document.addEventListener('visibilitychange', read)
    void read()
    return () => {
      live = false
      off()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', read)
    }
  }, [pull.projectId, pull.number, attempt, merged])

  const reason = readError ? 'Refresh details before merging.' : detail ? mergeReason(detail, method) : 'Reading pull request…'
  async function merge() {
    if (!detail || !method || reason || readError || locked.current) return
    const shown = detail
    const chosen = method
    locked.current = true
    setConfirming(true)
    try {
      const yes = await ask({ title: 'Merge pull request?', message: mergeQuestion(shown, chosen), submit: methodLabel[chosen], danger: true })
      setConfirming(false)
      if (!yes) return
      setBusy(true)
      setError('')
      lastMethod.set(pull.projectId, chosen)
      await hive.pulls.merge(pull.projectId, pull.number, { head: shown.head, method: chosen })
      rememberPull({ ...shown.pull, state: 'merged' })
      setMerged(true)
    } catch (e) {
      setError(message(e))
      if (e instanceof HiveError && e.code === 'conflict') {
        setDetail(null)
        retry(n => n + 1)
      }
    } finally { locked.current = false; setBusy(false); setConfirming(false) }
  }
  const current = detail?.pull ?? pull
  return <div className="pull-panel">
    <h2 id="pull-dialog-title">#{current.number} · {current.title}</h2>
    <div className="pull-summary"><span>{merged ? 'Merged' : current.state} · {current.branch}{detail && ' → ' + detail.base}</span>
      <button onClick={() => run(hive.system.openExternal(current.url))}>Open on GitHub</button></div>
    {detail && <>
      <p><span className="review-add">+{detail.additions}</span> <span className="review-remove">−{detail.deletions}</span></p>
      <h3>Checks</h3>
      {detail.checks.length ? <ul className="pull-checks">{detail.checks.map(check => <li key={check.name + (check.url ?? '')}>
        <span>{check.name}</span><span>{check.state}</span>
        {check.url && <button onClick={() => run(hive.system.openExternal(check.url!))}>Open</button>}
      </li>)}</ul> : <p>No checks</p>}
    </>}
    {(error || readError) && <p role="alert">{error || readError} <button disabled={busy} onClick={() => { setError(''); retry(n => n + 1) }}>Refresh details</button></p>}
    {merged ? <p role="status">Pull request merged.{tree && ' You can now remove its worktree.'}</p> : <>
      {detail && detail.methods.length > 0 && <label>Merge method<select disabled={busy} value={method ?? ''} onChange={e => {
        const next = detail.methods.find(m => m === e.target.value)
        if (next) { lastMethod.set(pull.projectId, next); setMethod(next) }
      }}>{detail.methods.map(m => <option key={m} value={m}>{methodLabel[m]}</option>)}</select></label>}
      <p role="status">{busy ? 'Merge in progress…' : reason || 'Ready to merge.'}</p>
    </>}
    <footer><button autoFocus disabled={busy} onClick={close}>Close</button>
      {merged ? tree && <button onClick={() => { close(); run(removeTree(tree)) }}>Remove worktree</button> :
        <button className="primary" disabled={busy || confirming || !!reason || !!readError} onClick={() => void merge()}>{busy ? 'Merging…' : method ? methodLabel[method] : 'Merge'}</button>}
    </footer>
  </div>
}
