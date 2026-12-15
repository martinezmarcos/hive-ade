import type { UiState } from '@shared/contract'
import { action, hint } from '../state/actions'
import { Icon, Tool } from './Icons'
const views = {
  explorer: { name: 'Explorer', icon: 'files', text: 'Worktree files will appear here.' },
  search: { name: 'Search', icon: 'search', text: 'Search across worktree files here.' },
  git: { name: 'Source control', icon: 'branch', text: 'Worktree changes will appear here.' }
} as const
export function Inspector({ view }: { view: UiState['rightSidebar']['view'] }) {
  const current = views[view]
  return (
    <aside className="inspector" aria-label="Worktree inspector">
      <div className="side-heading">
        <h2>Inspector</h2>
        <div className="view-switch">
          {(Object.keys(views) as (keyof typeof views)[]).map((v) => (
            <Tool
              key={v}
              icon={views[v].icon}
              title={hint(`sidebar.${v}`)}
              aria-pressed={view === v}
              onClick={() => action(`sidebar.${v}`)}
            />
          ))}
        </div>
      </div>
      <div className="inspect-view">
        <Icon name={current.icon} />
        <strong>{current.name}</strong>
      </div>
      <div className="inspect-message">
        <Icon name={current.icon} size={24} />
        <p>{current.text}</p>
        <small>Available in Build 2</small>
      </div>
    </aside>
  )
}
