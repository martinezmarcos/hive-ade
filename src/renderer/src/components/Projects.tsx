import { checksLabel } from '../state/harnessRules'
import { HarnessStatus } from './HarnessStatus'
import { SidebarAgents } from './SidebarAgents'
import { SidebarBots } from './SidebarBots'
import { WorkerMark } from './BotFace'
import { ScrollArea } from './ScrollArea'
import { StateMark, topState, WorkLight } from './StateMark'
import { useEffect, useState } from 'react'
import type { Project, TerminalInfo } from '@shared/contract'
import { blocks, moved } from '@shared/folders'
import { hive } from '../api'
import { action, hint } from '../state/actions'
import { run, useData } from '../state/data'
import {
  addProject,
  createTree,
  dropProject,
  editProject,
  editWorktreeSetup,
  enter,
  moveToFolder,
  removeProject,
  removeTree,
  renameFolder,
  renameTree,
  showSession,
  toggleFolder,
  toggleProject,
  ungroup
} from '../state/projects'
import { useLayouts } from '../state/layout'
import { markAllRead, useInbox } from '../state/inbox'
import { showView, useView } from '../state/view'
import { leaves } from '../state/tree'
import { terminalIdentity } from '../state/terminalIdentity'
import { Icon, Tool } from './Icons'
import { Menu, openMenu } from './Menu'
function elapsed(ms: number) {
  const minutes = Math.max(0, Math.floor(ms / 60000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return minutes + 'm'
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h'
  return Math.floor(minutes / 1440) + 'd'
}
const stateOf = (t: TerminalInfo) => t.exitCode !== null ? 'exited' : t.checks === 'running' ? 'working' : t.agent?.state
export function Projects({ active }: { active?: string }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(timer)
  }, [])
  const { projects, terminals, agents, settings, ui } = useData()
  const view = useView((s) => s.view)
  const unread = useInbox((s) => s.items.filter((i) => i.unread).length)
  const treeIds = projects.flatMap((p) => p.worktrees.map((w) => w.id))
  const layout = useLayouts((s) => (active ? s.byId[active] : undefined))
  const tab = layout?.tabs.find((t) => t.id === layout.activeTabId)
  const content = tab && leaves(tab.root).find((p) => p.id === tab.activePaneId)?.content
  const activeTerminal = content?.kind === 'terminal' ? content.terminalId : null
  const list = blocks(projects)
  const folders = list.flatMap((b) => b.folder ?? [])
  const closed = ui?.closedFolders ?? []
  const moves = (what: { folder: string } | { id: string }) => ([-1, 1] as const).map((step) => {
    const order = moved(projects, what, step)
    return <button key={step} disabled={!order} onClick={() => order && run(hive.projects.reorder(order))}>Move {step < 0 ? 'up' : 'down'}</button>
  })
  const project = (p: Project) => (
    <section key={p.id} className="project-group">
      <div
        className="project-row"
        draggable
        onDragStart={(e) => e.dataTransfer.setData('application/hive-project', p.id)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const from = e.dataTransfer.getData('application/hive-project')
          if (from) run(dropProject(from, p))
        }}
      >
        <button
          className="project-name"
          aria-expanded={!p.collapsed}
          title={p.name + ' · ' + p.path}
          onClick={() => run(toggleProject(p))}
        >
          <span className={'chevron ' + (p.collapsed ? '' : 'open')}>
            <Icon name="chevron" size={13} />
          </span>
          <span style={{ color: p.color ?? 'var(--muted)' }}>
            <Icon name={p.collapsed ? 'folder' : 'folderOpen'} />
          </span>
          <strong>{p.name}</strong>
          <small>{p.worktrees.length}</small>
          {p.collapsed && <StateMark state={topState(terminals.filter(t => p.worktrees.some(w => w.id === t.worktreeId)).map(stateOf))} />}
        </button>
        <Menu hintSide="right" title={'Manage ' + p.name}>
          {p.isGitRepo && (
            <button title={hint('worktree.create')} onClick={() => run(createTree(p))}>
              Create worktree
            </button>
          )}
          {p.isGitRepo && <button onClick={() => run(editWorktreeSetup(p))}>Worktree setup…</button>}
          <button onClick={() => run(editProject(p, 'name'))}>Rename project</button>
          <button onClick={() => run(editProject(p, 'color'))}>Set colour</button>
          {moves({ id: p.id })}
          {folders.filter((f) => f !== p.folder).map((f) => <button key={f} onClick={() => run(moveToFolder(p, f))}>Move to {f}</button>)}
          <button onClick={() => run(moveToFolder(p))}>New folder…</button>
          {p.folder && <button onClick={() => run(moveToFolder(p, null))}>Take out of {p.folder}</button>}
          <button onClick={() => run(removeProject(p))}>Remove project</button>
        </Menu>
      </div>
      <div className={'fold ' + (p.collapsed ? '' : 'open')} inert={p.collapsed}>
        <div>
        {p.worktrees.map((w) => {
          const digit = treeIds.indexOf(w.id) + 1
          const sessions = terminals
            .filter((t) => t.worktreeId === w.id)
          const current = active === w.id && view === 'work'
          const changes = w.changes?.files ? w.changes : null
          return (
            <div key={w.id} className={'tree-group ' + (current ? 'current' : '')}>
              {current && sessions.some(t => stateOf(t) === 'working') && <WorkLight />}
              <div className="tree-row">
                <button
                  className="tree-select"
                  aria-current={active === w.id}
                  title={[w.name, w.path, digit <= 9 ? hint('worktree.select', digit) : '']
                    .filter(Boolean)
                    .join(' · ')}
                  onClick={() => run(enter(w.id))}
                >
                  <Icon name={p.isGitRepo ? 'branch' : 'folder'} size={14} />
                  <span>{w.name}</span>
                </button>
                <Menu hintSide="right" title={'Manage ' + w.name}>
                  <button title={hint('worktree.rename')} onClick={() => run(renameTree(w))}>
                    Rename worktree
                  </button>
                  {settings.general.openIn.map((entry, i) => <button key={i} onClick={() => run(hive.worktrees.openIn(w.id, entry.name))}>Open in {entry.name}</button>)}
                  {!w.isPrimary && (
                    <button title={hint('worktree.delete')} onClick={() => run(removeTree(w))}>
                      Remove worktree
                    </button>
                  )}
                </Menu>
              </div>
              {w.branch && (
                <div className="tree-meta">
                  <span title={w.branch}>{w.branch}</span>
                  {w.isPrimary && <small>Primary</small>}
                  {changes && (
                    <span className="counts" title={changes.files + (changes.files === 1 ? ' file changed' : ' files changed')}>
                      {/* A new image or an empty file changes no lines. */}
                      {!changes.additions && !changes.deletions && <>{changes.files} {changes.files === 1 ? 'file' : 'files'}</>}
                      {!!changes.additions && <b>+{changes.additions}</b>}
                      {!!changes.deletions && <i>−{changes.deletions}</i>}
                    </span>
                  )}
                </div>
              )}
              {sessions.map((t) => {
                const identity = terminalIdentity(t, agents)
                return (
                  <button
                    key={t.id}
                    className={'session-link ' + (t.agent?.state ?? '')}
                    aria-current={t.id === activeTerminal}
                    title={(t.harness ? t.harness.name + ' · ' + (agents.find(a => a.id === identity.agent)?.name ?? '') + ' · ' : '') + identity.title + ' · ' + (t.exitCode !== null ? 'Exited' : (checksLabel(t.checks) ?? t.agent?.state ?? identity.name))}
                    onClick={() => run(showSession(w.id, t.id))}
                  >
                    <WorkerMark botId={t.harness?.id} agent={identity.agent} size={14} moving={t.agent?.state === 'working'} />
                    <span>{t.harness?.name ?? identity.title}</span>
                    <HarnessStatus checks={t.checks} compact />
                    <StateMark state={stateOf(t)} checks={t.checks} />
                    {t.agent && (
                      <time
                        dateTime={new Date(t.agent.since).toISOString()}
                        title={new Date(t.agent.since).toLocaleString()}
                      >
                        {elapsed(now - t.agent.since)}
                      </time>
                    )}
                  </button>
                )
              })}
            </div>
          )
        })}
        </div>
      </div>
    </section>
  )
  return (
    <aside className="projects" aria-label="Projects">
      <nav className="side-nav" aria-label="Views">
        <button aria-current={view === 'inbox'} title={hint('inbox.open')} onClick={() => showView('inbox')}
          onContextMenu={(e) => openMenu(e, <button disabled={!unread} onClick={() => run(markAllRead())}>Mark all as read</button>)}>
          <Icon name="inbox" />
          <span>Inbox</span>
          {!!unread && <small>{unread > 99 ? '99+' : unread}</small>}
        </button>
        <button aria-current={view === 'board'} title={hint('board.open')} onClick={() => showView('board')}>
          <Icon name="board" /><span>Board</span>
        </button>
        <button aria-current={view === 'automations'} title={hint('automations.open')} onClick={() => showView('automations')}>
          <Icon name="clock" />
          <span>Automations</span>
        </button>
        <button aria-current={view === 'harnesses'} title={hint('harnesses.open')} onClick={() => showView('harnesses')}>
          <Icon name="bot" /><span>Bots</span>
        </button>
        <button aria-current={view === 'accounts'} title={hint('accounts.open')} onClick={() => showView('accounts')}>
          <Icon name="user" />
          <span>Accounts</span>
        </button>
        <button aria-current={view === 'flow'} onClick={() => showView('flow')}>
          <Icon name="activity" /><span>Flow</span>
        </button>
        <button aria-current={view === 'stats'} title={hint('stats.open')} onClick={() => showView('stats')}>
          <Icon name="stats" />
          <span>Stats &amp; usage</span>
        </button>
      </nav>
      <SidebarBots />
      <SidebarAgents />
      <header className="side-heading">
        <h2>Projects</h2>
        <Tool title="Add project folder" icon="add" onClick={() => run(addProject())} />
        <Tool
          icon="collapse"
          title={hint('projects.toggleCollapse')}
          onClick={() => action('projects.toggleCollapse')}
        />
      </header>
      <ScrollArea className="project-list">
        {!projects.length && <p className="panel-note">No projects yet.</p>}
        {list.map((block) => {
          const { folder } = block
          if (folder === null) return project(block.projects[0]!)
          const open = !closed.includes(folder)
          return (
            <section key={'folder ' + folder} className="project-folder">
              <div
                className="project-row"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const dropped = projects.find((p) => p.id === e.dataTransfer.getData('application/hive-project'))
                  if (dropped) run(moveToFolder(dropped, folder))
                }}
              >
                <button className="project-name" aria-expanded={open} title={folder} onClick={() => toggleFolder(folder)}>
                  <span className={'chevron ' + (open ? 'open' : '')}>
                    <Icon name="chevron" size={13} />
                  </span>
                  <span className="folder-name">{folder}</span>
                  <small>{block.projects.length}</small>
                  {!open && <StateMark state={topState(terminals.filter(t => block.projects.some(p => p.worktrees.some(w => w.id === t.worktreeId))).map(stateOf))} />}
                </button>
                <Menu hintSide="right" title={'Manage folder ' + folder}>
                  <button onClick={() => run(renameFolder(folder))}>Rename folder</button>
                  {moves({ folder })}
                  <button onClick={() => run(ungroup(folder))}>Ungroup</button>
                </Menu>
              </div>
              <div className={'fold ' + (open ? 'open' : '')} inert={!open}>
                <div>{block.projects.map(project)}</div>
              </div>
            </section>
          )
        })}
      </ScrollArea>
      <div className="project-footer"><button className="add-project" title="Add project folder" onClick={() => run(addProject())}>
        <Icon name="add" />
        Add project
      </button>
        <Tool icon="settings" title={hint('app.settings')} aria-pressed={view === 'settings'} onClick={() => showView('settings')} />
      </div>
    </aside>
  )
}
