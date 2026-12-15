import type { Worktree } from '@shared/contract'
import { useEffect, useState } from 'react'
import { action } from '../state/actions'
import { run } from '../state/data'
import { loadLayout, useLayouts } from '../state/layout'
import { addProject } from '../state/projects'
import { leaves } from '../state/tree'
import { Icon } from './Icons'
import { PaneTree } from './Pane'
export function Workspace({ w, light }: { w?: Worktree; light: boolean }) {
  const { byId, expanded } = useLayouts()
  const [error, setError] = useState(''),
    [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    setError('')
    if (w)
      void loadLayout(w.id).catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [w?.id, attempt])
  const layout = w && byId[w.id],
    tab = layout?.tabs.find((t) => t.id === layout.activeTabId)
  const activeNode = tab && leaves(tab.root).find((p) => p.id === tab.activePaneId)
  if (!w)
    return (
      <main className="workspace empty">
        <Icon name="folder" size={28} />
        <h2>No projects yet</h2>
        <button className="primary" onClick={() => run(addProject())}>
          Add a project folder
        </button>
      </main>
    )
  return (
    <main className="workspace">
      {layout && tab ? (
        <div className="pane-area" role="tabpanel">
          <PaneTree
            key={tab.id}
            node={expanded === tab.id && activeNode ? activeNode : tab.root}
            tab={tab}
            worktree={w.id}
            light={light}
          />
        </div>
      ) : (
        <div className="empty">
          <Icon name="shell" size={28} />
          <h2>{error ? 'Layout unavailable' : layout ? 'No open tabs' : 'Loading layout…'}</h2>
          {error ? (
            <>
              <p>{error}</p>
              <button onClick={() => retry((n) => n + 1)}>Retry</button>
            </>
          ) : (
            layout && (
              <button className="primary" onClick={() => action('tab.newTerminal')}>
                Open terminal
              </button>
            )
          )}
        </div>
      )}
    </main>
  )
}
