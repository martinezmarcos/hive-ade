import { useEffect, useMemo } from 'react'
import type { UiState, Worktree } from '@shared/contract'
import { action, hint } from '../state/actions'
import { useData } from '../state/data'
import { useGit, watchGit } from '../state/git'
import { Explorer } from './Explorer'
import { Tool } from './Icons'
import { Search } from './Search'
import { SourceControl } from './SourceControl'

const VIEWS = { explorer: 'files', search: 'search', git: 'branch' } as const
export function Inspector({ view, w }: { view: UiState['rightSidebar']['view']; w?: Worktree }) {
  const isRepo = useData((s) => !!s.projects.find((p) => p.id === w?.projectId)?.isGitRepo)
  const id = w?.id
  useEffect(() => (id && isRepo ? watchGit(id) : undefined), [id, isRepo])
  const status = useGit(s => id ? s[id]?.status : null)
  const count = useMemo(() => status ? new Set([...status.staged, ...status.unstaged].map(c => c.path)).size : 0, [status])
  return (
    <aside className="inspector" aria-label="Worktree inspector">
      <div className="view-switch" data-view={view}>
        <i className="glider" />
        {(Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map((v) => (
          <span key={v}>
            <Tool
              icon={VIEWS[v]}
              title={hint(`sidebar.${v}`)}
              aria-pressed={view === v}
              onClick={() => action(`sidebar.${v}`)}
            />
            {v === 'git' && !!count && <small>{count > 99 ? '99+' : count}</small>}
          </span>
        ))}
      </div>
      {w ? (
        <div className="inspect-body" key={view + w.id}>
          {view === 'explorer' ? <Explorer w={w} /> : view === 'search' ? <Search worktree={w.id} /> : <SourceControl w={w} />}
        </div>
      ) : (
        <p className="panel-note">Open a project to see its files.</p>
      )}
    </aside>
  )
}
