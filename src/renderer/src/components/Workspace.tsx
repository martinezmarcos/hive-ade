import type { Worktree } from '@shared/contract'
import { useEffect, useState } from 'react'
import { loadLayout, useLayouts } from '../state/layout'
import { leaves } from '../state/tree'
import { Stage } from './Art'
import { Home } from './Home'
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
  if (!w || (layout && !tab))
    return (
      <main className="workspace">
        <Stage art="head">
          <Home key={w?.id} w={w} />
        </Stage>
      </main>
    )
  return (
    <main className="workspace">
      {layout && tab ? (
        <Stage art="head">
          <div className="pane-area" role="tabpanel">
            <PaneTree
              key={tab.id}
              node={expanded === tab.id && activeNode ? activeNode : tab.root}
              tab={tab}
              worktree={w.id}
              light={light}
            />
          </div>
        </Stage>
      ) : (
        <div className="empty">
          {error && (
            <>
              <h2>Layout unavailable</h2>
              <p>{error}</p>
              <button onClick={() => retry((n) => n + 1)}>Retry</button>
            </>
          )}
        </div>
      )}
    </main>
  )
}
