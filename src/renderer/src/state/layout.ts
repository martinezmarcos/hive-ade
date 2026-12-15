import { create } from 'zustand'
import type { AgentId, Tab, WorktreeLayout } from '@shared/contract'
import { hive } from '../api'
import { data, report } from './data'
import { arrangeTabs, leaf, leaves, makeTab, prune, split } from './tree'

type Closed = { tab: Tab; sessions: Map<string, { agentId: AgentId | null; title: string }> }
export const useLayouts = create<{
  byId: Record<string, WorktreeLayout>
  expanded: string | null
  closed: Record<string, Closed[]>
}>(() => ({
  closed: {},
  byId: {},
  expanded: null
}))
const loading = new Map<string, Promise<void>>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const writes = new Map<string, Promise<void>>()
const recent = new Map<string, string[]>()
export const layoutFor = (id: string) => useLayouts.getState().byId[id]
function persist(id: string) {
  clearTimeout(timers.get(id))
  timers.delete(id)
  const snapshot = layoutFor(id)!
  const write = (writes.get(id) ?? Promise.resolve())
    .then(() => {
      if (data().projects.some((p) => p.worktrees.some((w) => w.id === id)))
        return hive.worktrees.saveLayout(id, snapshot)
    })
    .catch(report)
  writes.set(id, write)
}
export function flushLayouts() {
  for (const id of timers.keys()) persist(id)
  return Promise.all(writes.values())
}
window.addEventListener('pagehide', flushLayouts)
export function setLayout(id: string, layout: WorktreeLayout) {
  const previous = layoutFor(id)
  if (previous === layout) return
  layout = { ...layout, tabs: arrangeTabs(layout.tabs) }
  if (previous?.activeTabId && previous.activeTabId !== layout.activeTabId) {
    recent.set(id, [previous.activeTabId, ...(recent.get(id) ?? []).filter((t) => t !== previous.activeTabId)])
  }
  useLayouts.setState((s) => ({ byId: { ...s.byId, [id]: layout } }))
  clearTimeout(timers.get(id))
  timers.set(
    id,
    setTimeout(() => persist(id), 180)
  )
}
export function clean(id: string) {
  const layout = layoutFor(id)
  if (!layout) return
  const ids = new Set(
    data()
      .terminals.filter((t) => t.worktreeId === id)
      .map((t) => t.id)
  )
  setLayout(
    id,
    prune(layout, (p) => p.content.kind !== 'terminal' || ids.has(p.content.terminalId))
  )
}
export function loadLayout(id: string): Promise<void> {
  if (layoutFor(id)) return Promise.resolve()
  const pending = loading.get(id)
  if (pending) return pending
  const task = hive.worktrees
    .getLayout(id)
    .then((layout) => {
      useLayouts.setState((s) => ({ byId: { ...s.byId, [id]: layout } }))
      clean(id)
      const current = layoutFor(id)!
      const shown = new Set(
        current.tabs.flatMap((t) =>
          leaves(t.root).map((p) => p.content.kind === 'terminal' && p.content.terminalId)
        )
      )
      const missing = data()
        .terminals.filter((t) => t.worktreeId === id && !shown.has(t.id))
        .map((t) => makeTab(leaf(t.id)))
      if (missing.length)
        setLayout(id, { tabs: [...current.tabs, ...missing], activeTabId: current.activeTabId ?? missing[0]!.id })
    })
    .finally(() => loading.delete(id))
  loading.set(id, task)
  return task
}
export function editTab(id: string, tabId: string, edit: (tab: Tab) => Tab) {
  const layout = layoutFor(id)!
  setLayout(id, { ...layout, tabs: layout.tabs.map((t) => (t.id === tabId ? edit(t) : t)) })
}
export function activate(id: string, tabId: string, pane?: string) {
  const layout = layoutFor(id)!
  if (!layout.tabs.some((t) => t.id === tabId)) return
  setLayout(id, {
    activeTabId: tabId,
    tabs: pane ? layout.tabs.map((t) => (t.id === tabId ? { ...t, activePaneId: pane } : t)) : layout.tabs
  })
}
export function previousRecent(id: string) {
  return recent
    .get(id)
    ?.find((t) => layoutFor(id)?.tabs.some((tab) => tab.id === t) && t !== layoutFor(id)?.activeTabId)
}
export async function addTerminal(id: string, agentId: AgentId | null, direction?: 'column' | 'row') {
  await loadLayout(id)
  const before = layoutFor(id)!
  const target = before.tabs.find((t) => t.id === before.activeTabId)
  const terminal = await hive.terminals.create({ worktreeId: id, agentId, cols: 80, rows: 24 })
  const next = leaf(terminal.id)
  const layout = layoutFor(id)!
  const tab = layout.tabs.find((t) => t.id === target?.id)
  if (direction && tab && leaves(tab.root).some((p) => p.id === target?.activePaneId)) {
    editTab(id, tab.id, (t) => ({
      ...t,
      activePaneId: next.id,
      root: split(t.root, target!.activePaneId, next, direction)
    }))
  } else {
    const added = makeTab(next)
    setLayout(id, { tabs: [...layout.tabs, added], activeTabId: added.id })
  }
}

function remember(id: string, entry: Closed) {
  useLayouts.setState((s) => ({ closed: { ...s.closed, [id]: [...(s.closed[id] ?? []).slice(-19), entry] } }))
}
export async function closePanes(id: string, tab: Tab, paneId?: string) {
  const panes = leaves(tab.root)
  const sessions: Closed['sessions'] = new Map()
  for (const pane of panes) {
    if ((paneId && pane.id !== paneId) || pane.content.kind !== 'terminal') continue
    const terminalId = pane.content.terminalId
    const term = data().terminals.find((t) => t.id === terminalId)
    if (term) sessions.set(term.id, { agentId: term.agent?.id ?? null, title: term.title })
  }
  for (const terminal of sessions.keys()) await hive.terminals.close(terminal)
  const layout = layoutFor(id)!
  const removed = new Set(panes.filter((p) => !paneId || p.id === paneId).map((p) => p.id))
  setLayout(
    id,
    prune(layout, (p) => !removed.has(p.id))
  )
  if (removed.size === panes.length) remember(id, { tab, sessions })
}
export const canReopen = (id: string) => !!useLayouts.getState().closed[id]?.length
export async function reopen(id: string) {
  const stack = useLayouts.getState().closed[id] ?? []
  const entry = stack.at(-1)
  if (!entry) return
  useLayouts.setState((s) => ({ closed: { ...s.closed, [id]: stack.slice(0, -1) } }))
  const tab = structuredClone(entry.tab)
  const created: string[] = []
  try {
    for (const pane of leaves(tab.root)) {
      if (pane.content.kind !== 'terminal') continue
      const previous = entry.sessions.get(pane.content.terminalId)
      const terminal = await hive.terminals.create({
        worktreeId: id,
        agentId: previous?.agentId ?? null,
        cols: 80,
        rows: 24
      })
      created.push(terminal.id)
      if (previous && previous.title !== terminal.title) await hive.terminals.rename(terminal.id, previous.title)
      pane.content.terminalId = terminal.id
    }
    const layout = layoutFor(id)!
    setLayout(id, { tabs: [...layout.tabs, tab], activeTabId: tab.id })
  } catch (error) {
    remember(id, entry)
    await Promise.allSettled(created.map((t) => hive.terminals.close(t)))
    throw error
  }
}
