import { beforeEach, expect, it, vi } from 'vitest'
import { HiveError, type PaneNode, type WorktreeLayout } from '@shared/contract'
import { leaf, leaves, makeTab, split } from './tree'

globalThis.window ??= { addEventListener: () => {} } as never
const { hive } = await import('../api')
const { useData } = await import('./data')
const { addTerminal, adoptBeside, canReopen, clean, closePanes, flushLayouts, layoutFor, loadLayout, openContent, reopen, restartAgent, setLayout, useLayouts } = await import('./layout')

const worktree = 'worktree'
const terminal = (id: string) => ({
  id, worktreeId: worktree, title: id, cwd: '/', cols: 80, rows: 24, exitCode: null, agent: null, shellAgent: null, shellAccountId: null
})
function setup(...ids: string[]) {
  const first = leaf(ids[0]!)
  const tab = makeTab(first)
  for (const id of ids.slice(1)) tab.root = split(tab.root, first.id, leaf(id), 'row')
  setLayout(worktree, { tabs: [tab], activeTabId: tab.id })
  useData.setState({ terminals: ids.map(terminal) })
  return tab
}
beforeEach(() => {
  vi.restoreAllMocks()
  useLayouts.setState({ closed: {}, byId: {} })
  vi.spyOn(hive.terminals, 'close').mockResolvedValue()
})

it('ends a split pane and keeps the last pane when it closes the tab', async () => {
  const tab = setup('a', 'b')
  await closePanes(worktree, tab, tab.activePaneId)
  expect(hive.terminals.close).toHaveBeenCalledWith('a')
  expect(canReopen(worktree)).toBe(false)
  const last = layoutFor(worktree)!.tabs[0]!
  await closePanes(worktree, last, last.activePaneId)
  expect(hive.terminals.close).toHaveBeenCalledWith('b', { keep: true })
  expect(canReopen(worktree)).toBe(true)
})

it('shares the space equally each time a pane is added, whatever the sizes were', async () => {
  const tab = setup('a', 'b')
  setLayout(worktree, { tabs: [{ ...tab, root: { ...tab.root, ratio: 0.8 } as never }], activeTabId: tab.id })
  const create = vi.spyOn(hive.terminals, 'create').mockResolvedValue(terminal('c'))
  await addTerminal(worktree, 'claude', { direction: 'row', accountId: 'work' })
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'claude', accountId: 'work' }))
  const widths = (node: PaneNode, width = 1): number[] =>
    node.type === 'leaf' ? [width] : [...widths(node.children[0], width * node.ratio), ...widths(node.children[1], width * (1 - node.ratio))]
  for (const width of widths(layoutFor(worktree)!.tabs[0]!.root)) expect(width).toBeCloseTo(1 / 3)
})

it('puts an agent that another one opened beside it, and leaves the focus where it was', () => {
  const tab = setup('a', 'b')
  const event = { terminalId: 'c', worktreeId: worktree, besideId: 'a', direction: 'row' as const }
  useData.setState({ terminals: ['a', 'b', 'c'].map(terminal) })
  adoptBeside(event)
  adoptBeside(event)
  const [shown] = layoutFor(worktree)!.tabs
  expect(leaves(shown!.root).map((p) => p.content.kind === 'terminal' && p.content.terminalId)).toEqual(['a', 'c', 'b'])
  expect(shown!.activePaneId).toBe(tab.activePaneId)
})

it('ends the old terminal when restarting an agent', async () => {
  setup('a')
  vi.spyOn(hive.terminals, 'create').mockResolvedValue(terminal('replacement'))
  await restartAgent({ ...terminal('a'), agent: { id: 'codex', state: 'idle', accountId: null, since: 0 } })
  expect(hive.terminals.close).toHaveBeenCalledWith('a')
  expect(hive.terminals.create).toHaveBeenCalledWith(expect.objectContaining({ continueFrom: 'a' }))
})

it('can restart in the same pane with a new conversation when switching Codex accounts', async () => {
  setup('a')
  vi.spyOn(hive.terminals, 'create').mockResolvedValue(terminal('replacement'))
  vi.spyOn(hive.terminals, 'rename').mockResolvedValue()
  await restartAgent({ ...terminal('a'), agent: { id: 'codex', state: 'idle', accountId: 'old', since: 0 } }, false)
  expect(hive.terminals.create).toHaveBeenCalledWith({ worktreeId: worktree, agentId: 'codex', cols: 80, rows: 24 })
  expect(hive.terminals.close).toHaveBeenCalledWith('a')
  expect(hive.terminals.rename).toHaveBeenCalledWith('replacement', 'a')
  expect(leaves(layoutFor(worktree)!.tabs[0]!.root)[0]?.content).toEqual({ kind: 'terminal', terminalId: 'replacement' })
})

const missing = new HiveError('not-found', 'gone')
it('reopens a split and replaces a missing terminal with its old title', async () => {
  const tab = setup('a', 'b')
  await closePanes(worktree, tab)
  expect(vi.mocked(hive.terminals.close).mock.calls).toEqual([['a', { keep: true }], ['b', { keep: true }]])
  useData.setState({ terminals: [{ ...terminal('a'), title: 'newer event' }] })
  vi.spyOn(hive.terminals, 'reopen').mockResolvedValueOnce(terminal('a')).mockRejectedValueOnce(missing)
  vi.spyOn(hive.terminals, 'create').mockResolvedValue(terminal('replacement'))
  vi.spyOn(hive.terminals, 'rename').mockResolvedValue()
  await reopen(worktree)
  clean(worktree)
  expect(useData.getState().terminals[0]?.title).toBe('newer event')
  expect(hive.terminals.rename).toHaveBeenCalledWith('replacement', 'b')
  expect(leaves(layoutFor(worktree)!.tabs[0]!.root).map(p => p.content)).toEqual(
    ['a', 'replacement'].map(terminalId => ({ kind: 'terminal', terminalId }))
  )
})

it('rolls back a mixed reopen and keeps the original tab for retry', async () => {
  const tab = setup('a', 'b', 'c')
  await closePanes(worktree, tab)
  vi.mocked(hive.terminals.close).mockClear()
  const failure = new HiveError('internal', 'failed')
  vi.spyOn(hive.terminals, 'reopen').mockResolvedValueOnce(terminal('a')).mockRejectedValueOnce(missing)
    .mockRejectedValueOnce(failure)
  vi.spyOn(hive.terminals, 'create').mockResolvedValue(terminal('replacement'))
  vi.spyOn(hive.terminals, 'rename').mockResolvedValue()
  await expect(reopen(worktree)).rejects.toBe(failure)
  expect(hive.terminals.create).toHaveBeenCalledTimes(1)
  expect(vi.mocked(hive.terminals.close).mock.calls).toEqual([['a', { keep: true }], ['replacement']])
  expect(layoutFor(worktree)!.tabs).toEqual([])
  expect(useLayouts.getState().closed[worktree]?.[0]?.tab).toEqual(tab)
})

it('flushes a close during load and reopens it after loading the empty layout again', async () => {
  const project = { id: 'p', name: 'p', path: '/', color: null, collapsed: false, isGitRepo: false }
  useData.setState({
    projects: [{ ...project, worktrees: [{ id: worktree, projectId: 'p', name: 'w', path: '/', branch: null, isPrimary: true, changes: null }] }],
    terminals: [{ ...terminal('a'), shellAgent: 'codex' }]
  })
  const tab = makeTab(leaf('a'))
  const older = { tab: makeTab(leaf('older')), terminals: [] }
  let saved: WorktreeLayout = { tabs: [tab], activeTabId: tab.id, closed: [older] }
  vi.spyOn(hive.worktrees, 'getLayout').mockImplementation(async () => structuredClone(saved))
  vi.spyOn(hive.worktrees, 'saveLayout').mockImplementation(async (_, layout) => { saved = structuredClone(layout) })

  const loading = loadLayout(worktree)
  await closePanes(worktree, tab)
  await loading
  await flushLayouts()
  expect(saved.tabs).toEqual([])
  expect(saved.closed).toEqual([older, { tab, terminals: [{ id: 'a', agentId: null, title: 'a' }] }])

  useLayouts.setState({ byId: {}, closed: {} })
  useData.setState({ terminals: [] })
  await loadLayout(worktree)
  vi.spyOn(hive.terminals, 'reopen').mockResolvedValue(terminal('a'))
  await reopen(worktree)
  await flushLayouts()
  expect(saved).toEqual({ tabs: [tab], activeTabId: tab.id, closed: [older] })
})

it('retains the most recent twenty closed tabs in closing order', async () => {
  const tabs = []
  for (let i = 0; i < 22; i++) {
    const tab = setup(String(i))
    tabs.push(tab)
    await closePanes(worktree, tab)
  }
  expect(useLayouts.getState().closed[worktree]?.map(entry => entry.tab)).toEqual(tabs.slice(-20))
})

it('opens only one review per worktree, including reopening a closed review', async () => {
  setup('a')
  await openContent(worktree, { kind: 'review' }, { keep: true })
  const first = layoutFor(worktree)!.tabs.at(-1)!
  await openContent(worktree, { kind: 'review' }, { keep: true })
  expect(layoutFor(worktree)!.tabs).toHaveLength(2)
  expect(layoutFor(worktree)!.activeTabId).toBe(first.id)
  await closePanes(worktree, first)
  await openContent(worktree, { kind: 'review' }, { keep: true })
  const current = layoutFor(worktree)!.activeTabId
  await reopen(worktree)
  expect(layoutFor(worktree)!.tabs).toHaveLength(2)
  expect(layoutFor(worktree)!.activeTabId).toBe(current)
})
