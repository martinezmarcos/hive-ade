import { expect, it } from 'vitest'
import type { PickedElement } from '@shared/contract'
import { afterSend, barUrl, BLANK, bottomCorners, browserPlace, isActivePage, livePages, pageFailure, pageLabel, pagesIn, pickedFrom, pickedName, pointTarget, shownAddress, stillPending, terminalInSight } from './browserRules'
import { leaf, makeTab, paneOf, split } from './tree'

const page = (pageId: string, url = 'http://localhost:3000/') => paneOf({ kind: 'browser', pageId, url })

it('starts a page when it is first seen, and keeps it and its place until its pane closes', () => {
  const open = new Map([['a', 'http://a/'], ['b', 'http://b/'], ['c', 'http://c/'], ['new', BLANK]])
  expect(livePages([], open, ['b', 'new'])).toEqual(['b'])
  // Seen again in another order, or not seen at all, nobody moves.
  expect(livePages(['b'], open, ['a', 'b'])).toEqual(['b', 'a'])
  expect(livePages(['b', 'a'], open, [])).toEqual(['b', 'a'])
  expect(livePages(['b', 'a', 'c'], new Map([['a', 'http://a/'], ['c', 'http://c/']]), ['c'])).toEqual(['a', 'c'])
})

it('finds the pages of every layout, also inside splits', () => {
  const tab = makeTab(leaf('t'))
  tab.root = split(tab.root, tab.activePaneId, page('a'), 'row')
  expect([...pagesIn([undefined, { tabs: [tab, makeTab(page('b', BLANK))], activeTabId: tab.id }])]).toEqual([['a', 'http://localhost:3000/'], ['b', BLANK]])
})

it('knows which page is in the active pane', () => {
  const [a, b] = [page('a'), page('b')]
  const tab = makeTab(a)
  tab.root = split(a, a.id, b, 'row')
  const layouts = [undefined, { tabs: [tab], activeTabId: tab.id }]
  expect([isActivePage(layouts, 'a'), isActivePage(layouts, 'b')]).toEqual([true, false])
})

it('rounds only the corners that a pane shares with the frame', () => {
  const [a, b, c] = [page('a'), page('b'), page('c')]
  const root = split(split(a, a.id, b, 'row'), b.id, c, 'column')
  expect(bottomCorners(a, a.id)).toEqual({ left: true, right: true })
  expect(bottomCorners(root, a.id)).toEqual({ left: true, right: false })
  expect(bottomCorners(root, b.id)).toEqual({ left: false, right: false })
  expect(bottomCorners(root, c.id)).toEqual({ left: false, right: true })
  expect(bottomCorners(root, 'gone')).toBeNull()
})

it('opens beside the agent of the tab, the focused one first, and knows when there is a page already', () => {
  const [shell, one, two] = [leaf('shell'), leaf('one'), leaf('two')]
  const isAgent = (id: string) => id !== 'shell'
  const tab = makeTab(shell)
  expect(browserPlace(undefined, isAgent)).toEqual({})
  expect(browserPlace(tab, isAgent)).toEqual({})
  tab.root = split(split(shell, shell.id, one, 'row'), one.id, two, 'row')
  expect(browserPlace(tab, isAgent)).toEqual({ beside: one.id })
  tab.activePaneId = two.id
  expect(browserPlace(tab, isAgent)).toEqual({ beside: two.id })
  const web = page('a')
  tab.root = split(tab.root, shell.id, web, 'row')
  expect(browserPlace(tab, isAgent)).toEqual({ beside: two.id, open: web.id })
})

it('shortens an address, except where http is worth a look', () => {
  expect(shownAddress(BLANK)).toBe('')
  expect(shownAddress('http://localhost:3000/')).toBe('localhost:3000')
  expect(shownAddress('https://example.com/a?b=1#c')).toBe('example.com/a?b=1#c')
  expect(shownAddress('http://example.com/')).toBe('http://example.com')
  expect(shownAddress('http://localhost.example.com/')).toBe('http://localhost.example.com')
})

it('names a page by its title, and its title cannot break the tab', () => {
  expect(pageLabel('http://localhost:3000/a')).toBe('localhost:3000')
  expect(pageLabel('http://localhost:3000/', '  My\n\u202eshop ')).toBe('My shop')
  expect(pageLabel(BLANK)).toBe('Browser')
  expect(pageLabel(BLANK, 'x'.repeat(5_000))).toHaveLength(120)
})

it('says what to do about a page that did not load', () => {
  expect(pageFailure(-102, 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/')).toEqual({ title: 'Nothing is running at localhost:3000', text: 'Start the server, then retry.', url: 'http://localhost:3000/' })
  expect(pageFailure(-102, '', 'https://example.com/').title).toBe('example.com refused the connection')
  expect(pageFailure(-105, '', 'https://nope.example/').title).toBe('nope.example was not found')
  expect(pageFailure(-201, '', 'https://example.com/').title).toBe('example.com is not secure')
  expect(pageFailure(-310, 'ERR_TOO_MANY_REDIRECTS', 'https://example.com/').text).toBe('ERR_TOO_MANY_REDIRECTS')
  expect(pageFailure(-300, '', 'nonsense').title).toBe('The page did not load')
})

it('names an element by its component, and else by its tag', () => {
  const element = { tag: 'button', name: 'Buy\nnow', rect: { x: 0, y: 0, width: 160.4, height: 50 }, component: { framework: 'react', names: ['BuyButton', 'Shop'], file: null } } as unknown as PickedElement
  expect(pickedName(element)).toEqual({ title: 'BuyButton', detail: 'button “Buy now” · 160 × 50' })
  expect(pickedName({ ...element, component: null, name: null })).toEqual({ title: '<button>', detail: '160 × 50' })
  expect(pickedName({ ...element, component: { framework: 'vue', names: [], file: null } }).title).toBe('<button>')
})

it('sends to the agent used last, then to one in the tab, then to whoever is free', () => {
  const choices = [{ id: 'far', disabled: false }, { id: 'busy', disabled: true }, { id: 'near', disabled: false }, { id: 'new:claude', disabled: false }]
  expect(pointTarget(choices, 'far', ['near'])).toBe('far')
  expect(pointTarget(choices, 'a shell', ['busy', 'near'])).toBe('near')
  expect(pointTarget(choices, null, [])).toBe('far')
  expect(pointTarget([choices[1]!], 'busy', ['busy'])).toBe('')
})

it('knows whether an agent is on screen', () => {
  const [one, web] = [leaf('one'), page('a')]
  const tab = makeTab(one), other = makeTab(leaf('two'))
  tab.root = split(one, one.id, web, 'row')
  tab.activePaneId = web.id
  const layout = { tabs: [tab, other], activeTabId: tab.id }
  expect(terminalInSight(layout, null, 'one')).toBe(true)
  expect(terminalInSight(layout, tab.id, 'one')).toBe(false)
  expect(terminalInSight(layout, null, 'two')).toBe(false)
  expect(terminalInSight(undefined, null, 'one')).toBe(false)
})

it('shows where a page goes before it is there only when the user sent it', () => {
  const here = 'https://evil.example/', asked = 'https://shop.example/'
  expect(barUrl({ pending: null, failure: null }, here)).toBe(here)
  expect(barUrl({ pending: asked, failure: null }, here)).toBe(asked)
  expect(barUrl({ pending: null, failure: { url: asked } }, here)).toBe(asked)
  expect(stillPending(asked, asked)).toBe(asked)
  expect(stillPending(null, 'https://bank.example:81/')).toBeNull()
  // The page also cannot stay under the address that the user is waiting for.
  expect(stillPending(asked, 'https://bank.example:81/')).toBeNull()
})

it('lets go of the element that was sent, and of no other', () => {
  const page = (id: string) => ({ pick: { element: { id } } })
  expect(afterSend(page('a'), 'a')).toEqual({ sending: false, error: '', pick: null, comment: '' })
  expect(afterSend(page('b'), 'a')).toEqual({ sending: false, error: '' })
  expect(afterSend({ pick: null }, 'a')).toEqual({ sending: false, error: '' })
})

it('says where an element is from once its page is another', () => {
  const from = 'http://localhost:3000/cart'
  expect(pickedFrom(from, 'http://localhost:3000/cart?step=2#pay')).toBeNull()
  expect(pickedFrom(from, 'http://localhost:3000/')).toBe('localhost:3000/cart')
  expect(pickedFrom(from, 'http://localhost:4000/cart')).toBe('localhost:3000/cart')
})
