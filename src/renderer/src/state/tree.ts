import type { PaneContent, PaneNode, Tab, WorktreeLayout } from '@shared/contract'

export type Leaf = Extract<PaneNode, { type: 'leaf' }>
export const leaves = (node: PaneNode): Leaf[] => (node.type === 'leaf' ? [node] : node.children.flatMap(leaves))
export const paneOf = (content: PaneContent): Leaf => ({ type: 'leaf', id: crypto.randomUUID(), content })
export const leaf = (terminalId: string): Leaf => paneOf({ kind: 'terminal', terminalId })
export const sameContent = (a: PaneContent, b: PaneContent) =>
  a.kind === 'diff' && b.kind === 'diff'
    ? a.path === b.path && a.source.type === b.source.type && hashOf(a) === hashOf(b)
    : a.kind === 'review' && b.kind === 'review' || a.kind === 'file' && b.kind === 'file' && a.path === b.path
const hashOf = (c: Extract<PaneContent, { kind: 'diff' }>) => ('hash' in c.source ? c.source.hash : '')
export const makeTab = (root: Leaf): Tab => ({
  id: crypto.randomUUID(),
  customTitle: null,
  pinned: false,
  activePaneId: root.id,
  root
})

export function transform(node: PaneNode, visit: (node: PaneNode) => PaneNode | null): PaneNode | null {
  if (node.type === 'leaf') return visit(node)
  const first = transform(node.children[0], visit)
  const second = transform(node.children[1], visit)
  if (!first || !second) return first ?? second
  return visit(
    first === node.children[0] && second === node.children[1] ? node : { ...node, children: [first, second] }
  )
}

export function split(root: PaneNode, target: string, next: Leaf, direction: 'row' | 'column'): PaneNode {
  return transform(root, (node) =>
    node.id === target
      ? { type: 'split', id: crypto.randomUUID(), direction, ratio: 0.5, children: [node, next] }
      : node
  )!
}

export function prune(layout: WorktreeLayout, keep: (pane: Leaf) => boolean): WorktreeLayout {
  const tabs = layout.tabs.flatMap((tab) => {
    const root = transform(tab.root, (node) => (node.type === 'leaf' && !keep(node) ? null : node))
    if (!root) return []
    const panes = leaves(root)
    const activePaneId = panes.find((p) => p.id === tab.activePaneId)?.id ?? panes[0]!.id
    return root === tab.root && activePaneId === tab.activePaneId ? [tab] : [{ ...tab, root, activePaneId }]
  })
  const activeTabId = tabs.some((t) => t.id === layout.activeTabId) ? layout.activeTabId : (tabs[0]?.id ?? null)
  return tabs.length === layout.tabs.length &&
    tabs.every((t, i) => t === layout.tabs[i]) &&
    activeTabId === layout.activeTabId
    ? layout
    : { tabs, activeTabId }
}

export function reorder<T extends { id: string }>(items: T[], from: string, to: string) {
  const moved = items.find((item) => item.id === from)
  const index = items.findIndex((item) => item.id === to)
  if (!moved || index < 0) return items
  const rest = items.filter((item) => item !== moved)
  rest.splice(index, 0, moved)
  return rest
}

/** Adjacent splits along the same axis share the space equally. A perpendicular split stacks its children. */
export function equalize(root: PaneNode): PaneNode {
  function span(node: PaneNode, axis: 'row' | 'column'): number {
    if (node.type === 'leaf') return 1
    const a = span(node.children[0], axis),
      b = span(node.children[1], axis)
    return node.direction === axis ? a + b : Math.max(a, b)
  }
  return transform(root, (node) => {
    if (node.type === 'leaf') return node
    const a = span(node.children[0], node.direction),
      b = span(node.children[1], node.direction)
    return { ...node, ratio: a / (a + b) }
  })!
}

export function arrangeTabs(tabs: Tab[]) {
  return [...tabs.filter((tab) => tab.pinned), ...tabs.filter((tab) => !tab.pinned)]
}

export function nextTerminalTab(tabs: Tab[], index: number, step: 1 | -1) {
  for (let distance = 1; distance <= tabs.length; distance++) {
    const tab = tabs[(index + distance * step + tabs.length) % tabs.length]!
    const pane = leaves(tab.root).find((p) => p.id === tab.activePaneId)
    if (pane?.content.kind === 'terminal') return tab
  }
}
