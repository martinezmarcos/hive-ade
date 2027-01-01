import { create } from 'zustand'
import type { AgentId, ClosedTab, HiveEvents, PaneContent, Tab, TerminalInfo, WorktreeLayout } from '@shared/contract'
import { HiveError } from '@shared/contract'
import { hive } from '../api'
import { data, report, useData } from './data'
import { docKey, dropDoc, isDirty, moveDocs, openDoc, revealIn, type Reveal } from './docs'
import { arrangeTabs, equalize, leaf, leaves, makeTab, paneOf, prune, sameContent, split, transform, type Leaf } from './tree'

type VisibleLayout = Omit<WorktreeLayout, 'closed'>
export const useLayouts = create<{
  byId: Record<string, VisibleLayout>
  expanded: string | null
  closed: Record<string, ClosedTab[]>
  /** Tab per worktree that the next single click in a list may reuse. */
  preview: Record<string, string | null>
}>(() => ({
  preview: {},
  closed: {},
  byId: {},
  expanded: null
}))
const loading = new Map<string, Promise<void>>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const writes = new Map<string, Promise<void>>()
const recent = new Map<string, string[]>()
const activeTerminals = new Map<string, string>()
export const lastTerminal = (id: string) => activeTerminals.get(id)
export const layoutFor = (id: string) => useLayouts.getState().byId[id]
function persist(id: string) {
  clearTimeout(timers.get(id))
  timers.delete(id)
  const snapshot = { ...layoutFor(id)!, closed: useLayouts.getState().closed[id] ?? [] }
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
function scheduleSave(id: string) {
  clearTimeout(timers.get(id))
  timers.set(id, setTimeout(() => persist(id), 180))
}
export function setLayout(id: string, layout: VisibleLayout) {
  const previous = layoutFor(id)
  const tab = layout.tabs.find(t => t.id === layout.activeTabId)
  const active = tab && leaves(tab.root).find(p => p.id === tab.activePaneId)?.content
  if (active?.kind === 'terminal') activeTerminals.set(id, active.terminalId)
  if (previous === layout) return
  layout = { ...layout, tabs: arrangeTabs(layout.tabs) }
  if (previous?.activeTabId && previous.activeTabId !== layout.activeTabId) {
    recent.set(id, [previous.activeTabId, ...(recent.get(id) ?? []).filter((t) => t !== previous.activeTabId)])
  }
  useLayouts.setState((s) => ({ byId: { ...s.byId, [id]: layout } }))
  scheduleSave(id)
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
    .then(({ closed = [], ...layout }) => {
      useLayouts.setState((s) => ({
        byId: { ...s.byId, [id]: s.byId[id] ?? layout },
        closed: { ...s.closed, [id]: [...closed, ...(s.closed[id] ?? [])].slice(-20) }
      }))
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
/** Gives a tab to a terminal that something else opened. A layout not loaded yet finds it by itself. */
export function adoptTerminal(id: string, terminalId: string) {
  const layout = layoutFor(id)
  if (!layout || !data().terminals.some((t) => t.id === terminalId)) return
  if (layout.tabs.some((t) => leaves(t.root).some((p) => p.content.kind === 'terminal' && p.content.terminalId === terminalId))) return
  const added = makeTab(leaf(terminalId))
  setLayout(id, { tabs: [...layout.tabs, added], activeTabId: layout.activeTabId ?? added.id })
}
/** Puts an agent that another one opened beside it, without taking the focus from the user. */
export function adoptBeside({ terminalId, worktreeId: id, besideId, direction }: HiveEvents['terminal.opened']) {
  const layout = layoutFor(id)
  if (!layout || !data().terminals.some((t) => t.id === terminalId)) return
  const paneWith = (tab: Tab, terminal: string) => leaves(tab.root).find((p) => p.content.kind === 'terminal' && p.content.terminalId === terminal)
  if (layout.tabs.some((t) => paneWith(t, terminalId))) return
  const tab = layout.tabs.find((t) => paneWith(t, besideId))
  if (!tab) return adoptTerminal(id, terminalId)
  editTab(id, tab.id, (t) => ({ ...t, root: equalize(split(t.root, paneWith(t, besideId)!.id, leaf(terminalId), direction)) }))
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
export function keepTab(id: string, tabId: string) {
  if (useLayouts.getState().preview[id] === tabId)
    useLayouts.setState((s) => ({ preview: { ...s.preview, [id]: null } }))
}
/** Forgets files that no tab of the worktree shows any more. */
function releaseDocs(id: string, tabs: Tab[]) {
  const open = new Set(
    layoutFor(id)!.tabs.flatMap((t) => leaves(t.root).map((p) => p.content.kind === 'file' && p.content.path))
  )
  for (const pane of tabs.flatMap((t) => leaves(t.root)))
    if (pane.content.kind === 'file' && !open.has(pane.content.path)) dropDoc(id, pane.content.path)
}
/** Shows a file or diff, in the tab that already has it when there is one. */
export async function openContent(
  id: string,
  content: PaneContent,
  { keep = false, reveal }: { keep?: boolean; reveal?: Reveal } = {}
) {
  await loadLayout(id)
  const layout = layoutFor(id)!
  if (content.kind === 'file') openDoc(id, content.path)
  for (const tab of layout.tabs) {
    const pane = leaves(tab.root).find((p) => sameContent(p.content, content))
    if (!pane) continue
    activate(id, tab.id, pane.id)
    if (keep) keepTab(id, tab.id)
    if (reveal && content.kind === 'file') revealIn(docKey(id, content.path), reveal)
    return
  }
  const added = makeTab(paneOf(content))
  const old = layout.tabs.find((t) => t.id === useLayouts.getState().preview[id])
  const only = old?.root.type === 'leaf' && !old.pinned ? old.root.content : null
  const reusable = only && only.kind !== 'terminal' && only.kind !== 'review' && !(only.kind === 'file' && isDirty(id, only.path))
  setLayout(id, {
    tabs: reusable ? layout.tabs.map((t) => (t === old ? added : t)) : [...layout.tabs, added],
    activeTabId: added.id
  })
  if (reusable) releaseDocs(id, [old!])
  useLayouts.setState((s) => ({ preview: { ...s.preview, [id]: keep ? (reusable ? null : (s.preview[id] ?? null)) : added.id } }))
  if (reveal && content.kind === 'file') revealIn(docKey(id, content.path), reveal)
}
/** Points open tabs at the new place of a renamed file or folder. */
export function renameInTabs(id: string, from: string, to: string) {
  const renamed = (path: string) =>
    path === from ? to : path.startsWith(from + '/') ? to + path.slice(from.length) : path
  moveDocs(id, renamed)
  const layout = layoutFor(id)
  if (!layout) return
  setLayout(id, {
    ...layout,
    tabs: layout.tabs.map((tab) => ({
      ...tab,
      root: transform(tab.root, (n) =>
        n.type === 'leaf' && n.content.kind === 'file'
          ? { ...n, content: { ...n.content, path: renamed(n.content.path) } }
          : n
      )!
    }))
  })
}
/** Closes what showed a deleted file or folder, unless it has unsaved edits. */
export function closeDeleted(id: string, path: string) {
  const layout = layoutFor(id)
  if (!layout) return
  setLayout(
    id,
    prune(layout, ({ content: c }) => {
      const gone = c.kind === 'file' && (c.path === path || c.path.startsWith(path + '/'))
      return !gone || isDirty(id, c.path)
    })
  )
  releaseDocs(id, layout.tabs)
}
const starting = new Map<string, Promise<void>>()
/** Opens a terminal only when the worktree has nothing open. Two quick clicks still make one. */
export function ensureTerminal(id: string) {
  const pending = starting.get(id)
  if (pending) return pending
  const task = loadLayout(id)
    .then(() => (layoutFor(id)!.tabs.length ? undefined : addTerminal(id, null)))
    .finally(() => starting.delete(id))
  starting.set(id, task)
  return task
}
export async function addTerminal(id: string, agentId: AgentId | null, options: { direction?: 'column' | 'row'; accountId?: string; harnessId?: string; prompt?: string; command?: string } = {}) {
  await loadLayout(id)
  const { direction, accountId, harnessId, prompt, command } = options
  const before = layoutFor(id)!
  const target = before.tabs.find((t) => t.id === before.activeTabId)
  const terminal = await hive.terminals.create({ worktreeId: id, agentId, cols: 80, rows: 24, ...(accountId ? { accountId } : {}), ...(harnessId ? { harnessId } : {}), ...(prompt ? { prompt } : {}), ...(command ? { command } : {}) })
  await place(id, leaf(terminal.id), direction && target ? { tabId: target.id, paneId: target.activePaneId, direction } : undefined)
}
/** Puts a new pane beside another one, or in a tab of its own when that one is not there any more. */
export async function place(id: string, next: Leaf, beside?: { tabId: string; paneId: string; direction: 'column' | 'row' }) {
  await loadLayout(id)
  const layout = layoutFor(id)!
  const tab = beside && layout.tabs.find((t) => t.id === beside.tabId)
  if (tab && leaves(tab.root).some((p) => p.id === beside.paneId)) {
    editTab(id, tab.id, (t) => ({
      ...t,
      activePaneId: next.id,
      root: equalize(split(t.root, beside.paneId, next, beside.direction))
    }))
  } else {
    const added = makeTab(next)
    setLayout(id, { tabs: [...layout.tabs, added], activeTabId: added.id })
  }
}
/** Waits for a terminal that something else just opened, and gives it a tab. */
export async function receiveTerminal(worktree: string, id: string) {
  if (!data().terminals.some((t) => t.id === id)) {
    const terminal = (await hive.terminals.list()).find((t) => t.id === id)
    if (terminal) useData.setState((s) => (s.terminals.some((t) => t.id === id) ? s : { terminals: [...s.terminals, terminal] }))
  }
  adoptTerminal(worktree, id)
}

/** Starts the agent again in the same pane, with the account in use now. */
export async function restartAgent({ id, worktreeId, agent, cols, rows, title }: TerminalInfo, continueConversation = true) {
  await loadLayout(worktreeId)
  const next = await hive.terminals.create({ worktreeId, agentId: agent!.id, cols, rows, ...(continueConversation ? { continueFrom: id } : {}) })
  const layout = layoutFor(worktreeId)!
  setLayout(worktreeId, {
    ...layout,
    tabs: layout.tabs.map((tab) => ({
      ...tab,
      root: transform(tab.root, (n) =>
        n.type === 'leaf' && n.content.kind === 'terminal' && n.content.terminalId === id
          ? { ...n, content: { kind: 'terminal', terminalId: next.id } }
          : n
      )!
    }))
  })
  await hive.terminals.close(id)
  if (!continueConversation && next.title !== title) await hive.terminals.rename(next.id, title)
}

function remember(id: string, entry: ClosedTab) {
  useLayouts.setState((s) => ({ closed: { ...s.closed, [id]: [...(s.closed[id] ?? []).slice(-19), entry] } }))
  scheduleSave(id)
}
export async function closePanes(id: string, tab: Tab, paneId?: string) {
  const panes = leaves(tab.root)
  const sessions = new Map<string, ClosedTab['terminals'][number]>()
  for (const pane of panes) {
    if ((paneId && pane.id !== paneId) || pane.content.kind !== 'terminal') continue
    const terminalId = pane.content.terminalId
    const term = data().terminals.find((t) => t.id === terminalId)
    if (term) sessions.set(term.id, { id: term.id, agentId: term.agent?.id ?? null, title: term.title })
  }
  if (!layoutFor(id)) await loadLayout(id)
  const removed = new Set(panes.filter((p) => !paneId || p.id === paneId).map((p) => p.id))
  const wholeTab = removed.size === panes.length
  for (const terminal of sessions.keys()) {
    if (wholeTab) await hive.terminals.close(terminal, { keep: true })
    else await hive.terminals.close(terminal)
  }
  const layout = layoutFor(id)!
  setLayout(
    id,
    prune(layout, (p) => !removed.has(p.id))
  )
  releaseDocs(id, [tab])
  if (wholeTab) remember(id, { tab, terminals: [...sessions.values()] })
}
export const canReopen = (id: string) => !!useLayouts.getState().closed[id]?.length
export async function reopen(id: string) {
  const stack = useLayouts.getState().closed[id] ?? []
  const entry = stack.at(-1)
  if (!entry) return
  useLayouts.setState((s) => ({ closed: { ...s.closed, [id]: stack.slice(0, -1) } }))
  scheduleSave(id)
  let tab = structuredClone(entry.tab)
  if (leaves(tab.root).some(p => p.content.kind === 'review')) {
    const existing = layoutFor(id)?.tabs.find(t => leaves(t.root).some(p => p.content.kind === 'review'))
    if (existing) {
      const remaining = prune({ tabs: [tab], activeTabId: tab.id }, p => p.content.kind !== 'review').tabs[0]
      if (!remaining) { activate(id, existing.id); return }
      tab = remaining
    }
  }
  const rollback: (() => Promise<void>)[] = []
  try {
    for (const pane of leaves(tab.root)) {
      if (pane.content.kind !== 'terminal') continue
      const oldId = pane.content.terminalId
      let terminal: TerminalInfo
      try {
        terminal = await hive.terminals.reopen(oldId)
        rollback.push(() => hive.terminals.close(oldId, { keep: true }))
      } catch (error) {
        if (!(error instanceof HiveError && error.code === 'not-found')) throw error
        const previous = entry.terminals.find((t) => t.id === oldId)
        terminal = await hive.terminals.create({
          worktreeId: id,
          agentId: previous?.agentId ?? null,
          cols: 80,
          rows: 24
        })
        rollback.push(() => hive.terminals.close(terminal.id))
        if (previous && previous.title !== terminal.title) {
          await hive.terminals.rename(terminal.id, previous.title)
          terminal = { ...terminal, title: previous.title }
        }
      }
      // clean may run before terminal.changed arrives. Preserve newer event data if it already arrived.
      useData.setState((s) => s.terminals.some((t) => t.id === terminal.id)
        ? s : { terminals: [...s.terminals, terminal] })
      pane.content.terminalId = terminal.id
    }
    const layout = layoutFor(id)!
    setLayout(id, { tabs: [...layout.tabs, tab], activeTabId: tab.id })
  } catch (error) {
    await Promise.allSettled(rollback.map((close) => close()))
    remember(id, entry)
    throw error
  }
}
