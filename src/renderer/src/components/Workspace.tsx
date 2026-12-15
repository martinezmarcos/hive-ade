import type { Worktree, Project, Tab, TerminalInfo } from '@shared/contract'
import { useEffect, useState } from 'react'
import { action, hint } from '../state/actions'
import { run, useData } from '../state/data'
import { activate, addTerminal, canReopen, editTab, loadLayout, setLayout, useLayouts } from '../state/layout'
import { addProject } from '../state/projects'
import { leaves, reorder } from '../state/tree'
import { Icon } from './Icons'
import { Menu } from './Menu'
import { Command, PaneTree } from './Pane'
function tabTerm(t: Tab, terms: TerminalInfo[]) {
  const content = leaves(t.root).find((p) => p.id === t.activePaneId)?.content
  return content?.kind === 'terminal' ? terms.find((v) => v.id === content.terminalId) : undefined
}
export function Workspace({ project, w, light }: { project?: Project; w?: Worktree; light: boolean }) {
  const { agents, terminals, settings } = useData()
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
      <div className="workspace-heading">
        <div className="workspace-title">
          <div className="breadcrumb">
            <Icon name="folder" size={13} />
            <span title={project?.name}>{project?.name}</span>
            <span>/</span> Worktree
          </div>
          <h1 title={w.name}>{w.name}</h1>
        </div>
        <div className="new-session">
          <button title={hint('tab.newTerminal')} disabled={!layout} onClick={() => action('tab.newTerminal')}>
            <Icon name="add" size={15} />
            Terminal
          </button>
          <Menu title="Choose session type" icon="down">
            {agents.map((a) => (
              <button
                key={a.id}
                disabled={!settings.agents[a.id].enabled || !a.binaryPath}
                title={
                  a.binaryPath && a.id === settings.agents.default
                    ? hint('tab.newAgent')
                    : (a.binaryPath ?? a.installHint)
                }
                onClick={() => run(addTerminal(w.id, a.id))}
              >
                {a.name}
                {!a.binaryPath ? ' (unavailable)' : ''}
              </button>
            ))}
          </Menu>
        </div>
      </div>
      <div className="tabs">
        <div className="tab-scroll" role="tablist" aria-label="Worktree tabs">
          {layout?.tabs.map((t, index) => {
            const term = tabTerm(t, terminals),
              title = t.customTitle ?? term?.title ?? 'Pane'
            return (
              <button
                className={'tab ' + (t.id === tab?.id ? 'chosen' : '')}
                key={t.id}
                role="tab"
                aria-selected={t.id === tab?.id}
                title={[title, t.pinned ? 'Pinned' : '', index < 9 ? hint('tab.select', index + 1) : '']
                  .filter(Boolean)
                  .join(' · ')}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('application/hive-tab', t.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  setLayout(w.id, {
                    ...layout,
                    tabs: reorder(layout.tabs, e.dataTransfer.getData('application/hive-tab'), t.id)
                  })
                }}
                onClick={() => activate(w.id, t.id)}
              >
                <Icon name={t.pinned ? 'pin' : term?.agent ? 'agent' : 'shell'} size={14} />
                <span>{title}</span>
              </button>
            )
          })}
        </div>
        <Menu title="Tab actions">
          {tab && (
            <>
              <Command id="tab.rename" label="Rename tab" />
              <button onClick={() => editTab(w.id, tab.id, (t) => ({ ...t, pinned: !t.pinned }))}>
                {tab.pinned ? 'Unpin' : 'Pin'} tab
              </button>
              {[-1, 1].map((step) => {
                const neighbor = layout!.tabs[layout!.tabs.indexOf(tab) + step]
                return (
                  <button
                    key={step}
                    disabled={!neighbor || neighbor.pinned !== tab.pinned}
                    onClick={() =>
                      setLayout(w.id, { ...layout!, tabs: reorder(layout!.tabs, tab.id, neighbor!.id) })
                    }
                  >
                    Move {step < 0 ? 'left' : 'right'}
                  </button>
                )
              })}
              <Command id="tab.close" label="Close tab" />
              <hr />
            </>
          )}
          <button disabled={!canReopen(w.id)} title={hint('tab.reopen')} onClick={() => action('tab.reopen')}>
            Reopen closed tab
          </button>
        </Menu>
      </div>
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
