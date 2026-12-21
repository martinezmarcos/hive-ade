import { PullButton } from './PullRequests'
import { LoadNote } from './LoadNote'
import { memo, useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import type { DiffSource, GitChange, GitCommit, GitStatus, Worktree } from '@shared/contract'
import { hive } from '../api'
import { run, useData } from '../state/data'
import { refreshGit, STATUS_LETTER, useGit } from '../state/git'
import { openContent } from '../state/layout'
import { ask } from './Dialogs'
import { baseName, dirName, FileMark } from './FileMark'
import { useGlide } from './glide'
import { Icon, Tool } from './Icons'
import { Menu } from './Menu'
import { openPalette } from './Palette'
import { ScrollArea } from './ScrollArea'

import { ChangeFolders } from './ChangeFolders'

const PAGE = 40
/** Half-written messages, per worktree. */
const useDrafts = create<Record<string, string>>(() => ({}))
export function ago(ms: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - ms) / 60000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return minutes + 'm'
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h'
  return minutes < 525600 ? Math.floor(minutes / 1440) + 'd' : Math.floor(minutes / 525600) + 'y'
}

function Change({
  id,
  change,
  source,
  children
}: {
  id: string
  change: GitChange
  source: DiffSource
  children?: React.ReactNode
}) {
  const show = (keep: boolean) => run(openContent(id, { kind: 'diff', path: change.path, source }, { keep }))
  return (
    <div className={'change ' + change.status} data-glide={source.type === 'commit' ? undefined : source.type + change.path}>
      <button
        className="file-row"
        title={(change.previousPath ? change.previousPath + ' → ' : '') + change.path + ' · ' + change.status}
        onClick={() => show(false)}
        onDoubleClick={() => show(true)}
      >
        <FileMark path={change.path} />
        <span>{baseName(change.path)}</span>
        <small>{dirName(change.path)}</small>
        <span className="counts">
          {!!change.additions && <b>+{change.additions}</b>} {!!change.deletions && <i>−{change.deletions}</i>}
        </span>
        <b className="letter">{STATUS_LETTER[change.status]}</b>
      </button>
      {children && <span className="row-tools">{children}</span>}
    </div>
  )
}

function Commit({ id, commit }: { id: string; commit: GitCommit }) {
  const [files, setFiles] = useState<GitChange[] | null>(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const load = () => {
    setError('')
    void hive.git.commitFiles(id, commit.hash).then(setFiles, e => setError(e.message))
  }
  return (
    <div className={'commit ' + (open ? 'open' : '')}>
      <button
        className="commit-row"
        aria-expanded={open}
        title={[commit.subject, commit.body, `${commit.author} · ${new Date(commit.authoredAt).toLocaleString()} · ${commit.shortHash}`]
          .filter(Boolean)
          .join('\n\n')}
        onClick={() => {
          setOpen(!open)
          if (!files && !open) load()
        }}
      >
        <i className="node" />
        <span className="commit-subject">{commit.subject}</span>
        {commit.refs.slice(0, 2).map((ref) => (
          <em key={ref}>{ref}</em>
        ))}
        <time>{ago(commit.authoredAt)}</time>
      </button>
      <div className={'fold ' + (open ? 'open' : '')} inert={!open}>
        <div>
          <p className="commit-meta">
            {commit.author}
            <button title="Copy hash" onClick={() => run(hive.system.writeClipboard(commit.hash))}>
              {commit.shortHash}
            </button>
          </p>
          {open && !files && <LoadNote loading="Loading files…" failure={error ? { message: error, retry: load } : null} />}
          {files?.length === 0 && <p className="panel-note">No changed files.</p>}
          {files?.map((change) => (
            <Change key={change.path} id={id} change={change} source={{ type: 'commit', hash: commit.hash }} />
          ))}
        </div>
      </div>
    </div>
  )
}

function Log({ id }: { id: string }) {
  const [commits, setCommits] = useState<GitCommit[] | null>(null)
  const [more, setMore] = useState(false)
  const count = useRef(PAGE)
  const [error, setError] = useState('')
  const turn = useRef(0)
  const load = () => {
    const request = ++turn.current
    setError('')
    void hive.git.log(id, { limit: count.current + 1, skip: 0 }).then(next => {
      if (turn.current !== request) return
      setMore(next.length > count.current)
      setCommits(next.slice(0, count.current))
    }, e => { if (turn.current === request) setError(e.message) })
  }
  useEffect(() => {
    const off = hive.on('git.changed', e => { if (e.worktreeId === id) load() })
    load()
    return () => { turn.current++; off() }
  }, [id])
  return (
    <section>
      <header className="section-head">
        <strong>Commits</strong>
      </header>
      {(!commits || error) && <LoadNote loading="Loading commits…" failure={error ? { message: error, retry: load } : null} />}
      {commits?.map((c) => <Commit key={c.hash} id={id} commit={c} />)}
      {commits && !commits.length && <p className="panel-note">No commits yet.</p>}
      {more && (
        <button
          className="more"
          onClick={() => {
            count.current += PAGE
            void load()
          }}
        >
          Show more
        </button>
      )}
    </section>
  )
}

export function SourceControl({ w }: { w: Worktree }) {
  const id = w.id
  const { status, error } = useGit((s) => s[id]) ?? { status: null, error: '' }
  const isRepo = useData((s) => s.projects.find((p) => p.id === w.projectId)?.isGitRepo)
  const tree = useData(s => s.settings.git.changesView === 'tree')
  const agent = useData((s) => s.settings.git.commitMessageAgent)
  const agentName = useData((s) => s.agents.find((a) => a.id === agent && a.binaryPath)?.name)
  const message = useDrafts((s) => s[id] ?? '')
  const [busy, setBusy] = useState('')
  if (!isRepo)
    return (
      <div className="inspect-message">
        <Icon name="branch" size={24} />
        <p>This folder is not a Git repository.</p>
      </div>
    )
  const trouble = error ? { message: error, retry: () => void refreshGit(id) } : null
  if (!status) return <LoadNote loading="Reading changes…" failure={trouble} />
  const write = (text: string) => useDrafts.setState({ [id]: text })
  const task = (name: string, work: () => Promise<unknown>) => {
    if (busy) return
    setBusy(name)
    run(work().finally(() => setBusy('')))
  }
  const { staged, unstaged, ahead, behind, upstream, operation } = status
  const ready = unstaged.filter((c) => c.status !== 'conflicted').map((c) => c.path)
  const conflicts = unstaged.length - ready.length
  const commit = (amend: boolean) =>
    task('commit', async () => {
      let text = message
      if (amend && !text.trim()) {
        const last = (await hive.git.log(id, { limit: 1, skip: 0 }))[0]
        text = last ? [last.subject, last.body].filter(Boolean).join('\n\n') : ''
      }
      if (!staged.length && !amend && ready.length) await hive.git.stage(id, ready)
      await hive.git.commit(id, text, { amend })
      // Keep what was typed while the hooks ran.
      if ((useDrafts.getState()[id] ?? '') === message) write('')
    })
  const canCommit = !!message.trim() && !conflicts && (!!staged.length || !!ready.length || operation === 'merge')
  return (
    <div className="panel git">
      <header className="panel-head">
        <button className="branch" title={'Switch branch · ' + (status.branch ?? 'Detached commit')} onClick={() => openPalette('branches')}>
          <Icon name="branch" size={13} />
          <span>{status.branch ?? 'Detached commit'}</span>
          <Icon name="down" size={12} />
        </button>
        <span className="spacer" />
        {busy && <span className="spinner" role="status" aria-label={'Working: ' + busy} />}
        {!!behind && (
          <button className="sync" disabled={!!busy} title={`Pull ${behind} commits`} onClick={() => task('pull', () => hive.git.pull(id))}>
            <Icon name="pull" size={12} />
            {behind}
          </button>
        )}
        {(!!ahead || (!upstream && !!status.branch)) && (
          <button
            className="sync"
            disabled={!!busy}
            title={upstream ? `Push ${ahead} commits to ${upstream}` : 'Publish this branch'}
            onClick={() => task('push', () => hive.git.push(id))}
          >
            <Icon name="push" size={12} />
            {upstream ? ahead : 'Publish'}
          </button>
        )}
        <Tool icon="refresh" title="Fetch" disabled={!!busy} onClick={() => task('fetch', () => hive.git.fetch(id))} />
        <Menu title="Source control actions">
          <button onClick={() => task('pull', () => hive.git.pull(id))}>Pull</button>
          <button onClick={() => task('push', () => hive.git.push(id))}>Push</button>
          <hr />
          <button disabled={!!operation} onClick={() => commit(true)}>
            Amend last commit
          </button>
        </Menu>
      </header>
      <button className="source-review" onClick={() => run(openContent(id, { kind: 'review' }, { keep: true }))}><Icon name="review" />Review</button>
      <PullButton worktree={id} source />
      {operation && (
        <p className="panel-note warn">
          A {operation} is in progress.{' '}
          {conflicts ? `Fix ${conflicts} ${conflicts === 1 ? 'file' : 'files'}, then stage them.` : 'Finish it in a terminal, or commit.'}
        </p>
      )}
      <form
        className="commit-box"
        onSubmit={(e) => {
          e.preventDefault()
          if (canCommit) commit(false)
        }}
      >
        <textarea
          value={message}
          rows={Math.min(8, Math.max(2, message.split('\n').length))}
          placeholder="Commit message"
          aria-label="Commit message"
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              if (canCommit) commit(false)
            }
          }}
        />
        <div>
          {agentName && (
            <Tool
              type="button"
              icon="sparkle"
              className={busy === 'message' ? 'thinking' : ''}
              title={`Write the message with ${agentName}`}
              disabled={!!busy || !(staged.length || unstaged.length)}
              onClick={() =>
                task('message', async () => {
                  const text = await hive.git.suggestMessage(id)
                  if ((useDrafts.getState()[id] ?? '') === message) write(text)
                })
              }
            />
          )}
          <button className="primary" disabled={!canCommit || !!busy}>
            {staged.length || !ready.length ? 'Commit' : 'Stage all and commit'}
          </button>
        </div>
      </form>
      {trouble && <LoadNote failure={trouble} />}
      <Changes id={id} status={status} tree={tree} />
    </div>
  )
}
const Changes = memo(function Changes({ id, tree, status }: { id: string; tree: boolean; status: GitStatus }) {
  const { staged, unstaged } = status
  const ready = unstaged.filter(c => c.status !== 'conflicted').map(c => c.path)
  const list = useRef<HTMLDivElement>(null)
  useGlide(list, id)
  const discard = async (changes: GitChange[]) => {
    const one = changes.length === 1 && baseName(changes[0]!.path)
    const created = changes.filter((c) => c.status === 'untracked').length
    const sure = await ask({
      title: one ? `Discard changes in ${one}?` : `Discard ${changes.length} files?`,
      message:
        created === changes.length
          ? 'New files go to the trash.'
          : 'This cannot be undone.' + (created ? ' New files go to the trash.' : ''),
      submit: 'Discard',
      danger: true
    })
    if (sure) await hive.git.discard(id, changes.map((c) => c.path))
  }
  return (
    <ScrollArea className="panel-scroll" containerRef={list}>
      {!!staged.length && (
        <section>
          <header className="section-head" data-glide="staged">
            <strong>Staged</strong>
            <small>{staged.length}</small>
            <span className="spacer" />
            <Tool icon="minimize" title="Unstage all" onClick={() => run(hive.git.unstage(id, staged.flatMap(bothPaths)))} />
          </header>
          <ChangeFolders key={id} tree={tree} changes={staged} staged={true} apply={paths => run(hive.git.unstage(id, paths))} render={c => (
            <Change key={c.path} id={id} change={c} source={{ type: 'staged' }}>
              <Tool icon="minimize" title={'Unstage ' + c.path} onClick={() => run(hive.git.unstage(id, bothPaths(c)))} />
            </Change>
          )} />
        </section>
      )}
      <section>
        <header className="section-head" data-glide="changes">
          <strong>Changes</strong>
          <small>{unstaged.length}</small>
          <span className="spacer" />
          {!!ready.length && (
            <>
              <Tool icon="undo" title="Discard all" onClick={() => run(discard(unstaged.filter((c) => c.status !== 'conflicted')))} />
              <Tool icon="add" title="Stage all" onClick={() => run(hive.git.stage(id, ready))} />
            </>
          )}
        </header>
        {!unstaged.length && <p className="panel-note">{staged.length ? 'Everything is staged.' : 'No changes.'}</p>}
        <ChangeFolders key={id} tree={tree} changes={unstaged} staged={false} apply={paths => run(hive.git.stage(id, paths))} render={c => (
          <Change key={c.path} id={id} change={c} source={{ type: 'unstaged' }}>
            {c.status !== 'conflicted' && <Tool icon="undo" title={'Discard ' + c.path} onClick={() => run(discard([c]))} />}
            <Tool icon="add" title={(c.status === 'conflicted' ? 'Mark as resolved: ' : 'Stage ') + c.path} onClick={() => run(hive.git.stage(id, [c.path]))} />
          </Change>
        )} />
      </section>
      <div data-glide="log">
        <Log id={id} />
      </div>
    </ScrollArea>
  )
})

/** Unstaging a rename must put back the old name too. */
const bothPaths = (c: GitChange) => (c.previousPath ? [c.previousPath, c.path] : [c.path])
