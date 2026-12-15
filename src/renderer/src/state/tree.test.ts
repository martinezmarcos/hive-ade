import { expect, it } from 'vitest'
import { equalize, leaf, leaves, makeTab, nextTerminalTab, prune, reorder, split } from './tree'

it('collapses nested splits and repairs focus after terminals disappear', () => {
  const a = leaf('a'),
    b = leaf('b'),
    c = leaf('c')
  const tab = makeTab(a)
  tab.root = split(split(a, a.id, b, 'row'), b.id, c, 'column')
  const original = { tabs: [tab], activeTabId: tab.id }
  const kept = prune(original, (p) => p === b)
  expect(kept.tabs[0]).toMatchObject({ root: b, activePaneId: b.id })
  expect(leaves(tab.root)).toEqual([a, b, c])
  expect(prune(original, () => false)).toEqual({ tabs: [], activeTabId: null })
  expect(prune(original, () => true)).toBe(original)
})
it('reorders without changing identity or mutating the source', () => {
  const items = ['a', 'b', 'c'].map((id) => ({ id }))
  expect(reorder(items, 'a', 'c')).toEqual([items[1], items[2], items[0]])
})

it('gives three adjacent panes equal widths', () => {
  const a = leaf('a'),
    b = leaf('b'),
    c = leaf('c')
  expect(equalize(split(split(a, a.id, b, 'row'), b.id, c, 'row'))).toMatchObject({
    ratio: 1 / 3,
    children: [a, { ratio: 0.5 }]
  })
})

it('cycles terminal tabs in either direction using the focused pane of each tab', () => {
  const first = makeTab(leaf('shell'))
  const file = leaf('file')
  file.content = { kind: 'file', path: 'README.md' }
  const mixed = makeTab(file)
  const agent = leaf('agent')
  mixed.root = split(file, file.id, agent, 'row')
  const last = makeTab(leaf('another shell'))
  const tabs = [first, mixed, last]
  expect(nextTerminalTab(tabs, 0, 1)).toBe(last)
  expect(nextTerminalTab(tabs, 2, -1)).toBe(first)
  expect(nextTerminalTab(tabs, 0, -1)).toBe(last)
  expect(nextTerminalTab(tabs, 1, -1)).toBe(first)
  expect(nextTerminalTab([mixed], 0, 1)).toBeUndefined()
  mixed.activePaneId = agent.id
  expect(nextTerminalTab(tabs, 0, 1)).toBe(mixed)
})
