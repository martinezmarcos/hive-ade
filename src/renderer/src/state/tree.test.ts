import { expect, it } from 'vitest'
import { equalize, leaf, leaves, makeTab, prune, reorder, split } from './tree'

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
