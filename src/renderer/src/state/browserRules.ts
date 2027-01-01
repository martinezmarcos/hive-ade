import { isLoopback, visibleText } from '@shared/browser'
import type { PaneNode, PickedElement, Tab, WorktreeLayout } from '@shared/contract'
import { leaves } from './tree'

export const BLANK = 'about:blank'

/** Text of a page on one line. It says what it likes, so nothing in it may hide or go on forever. */
export const pageText = (text: string, max = 200) => visibleText(text).replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * What the address bar says. Only what the user asked for may be there before it arrives: a page that could put its own
 * next address there would stay on screen under the name of another.
 */
export const barUrl = ({ pending, failure }: { pending: string | null; failure: { url: string } | null }, url: string) => pending ?? failure?.url ?? url
/** What the user still waits for, when the page starts to go somewhere. */
export const stillPending = (pending: string | null, started: string) => (pending === started ? pending : null)

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : '')
/** What a tab calls a page. */
export const pageLabel = (url: string, title = '') => pageText(title, 120) || hostOf(url) || 'Browser'

/** An address at rest. `http` stays in sight where somebody could be listening, which is anywhere but on this computer. */
export function shownAddress(url: string): string {
  if (url === BLANK || !URL.canParse(url)) return ''
  const { protocol, hostname, pathname, search, hash } = new URL(url)
  const short = protocol === 'https:' || isLoopback(hostname) ? url.slice(protocol.length + 2) : url
  return pathname === '/' && !search && !hash ? short.replace(/\/$/, '') : short
}

/**
 * Pages that exist. One starts when it is first on screen, goes on while its pane is open somewhere, and keeps its
 * place in the list: an element that moves in the document loads again.
 */
export function livePages(before: readonly string[], open: ReadonlyMap<string, string>, shown: readonly string[]): string[] {
  const kept = before.filter((id) => open.has(id))
  return [...kept, ...shown.filter((id) => !kept.includes(id) && (open.get(id) ?? BLANK) !== BLANK)]
}
export const pagesIn = (layouts: readonly (WorktreeLayout | undefined)[]) =>
  new Map(layouts.flatMap((layout) => (layout?.tabs ?? []).flatMap((tab) => leaves(tab.root)))
    .flatMap(({ content }) => (content.kind === 'browser' ? [[content.pageId, content.url] as const] : [])))
/** True for the page in the active pane of its tab. */
export const isActivePage = (layouts: readonly (WorktreeLayout | undefined)[], pageId: string) =>
  layouts.some((layout) => layout?.tabs.some((tab) => leaves(tab.root).some(({ id, content }) => id === tab.activePaneId && content.kind === 'browser' && content.pageId === pageId)))

export type Corners = { left: boolean; right: boolean }
/** Which round corners of the frame a pane is in. The heading has the upper ones. */
export function bottomCorners(node: PaneNode, paneId: string, corners: Corners = { left: true, right: true }): Corners | null {
  if (node.type === 'leaf') return node.id === paneId ? corners : null
  const row = node.direction === 'row'
  return bottomCorners(node.children[0], paneId, row ? { ...corners, right: false } : { left: false, right: false })
    ?? bottomCorners(node.children[1], paneId, row ? { ...corners, left: false } : corners)
}

/** Where a browser opens: beside the agent it is for, or in a tab of its own. */
export function browserPlace(tab: Tab | undefined, isAgent: (terminalId: string) => boolean): { open?: string; beside?: string } {
  if (!tab) return {}
  const panes = leaves(tab.root)
  const first = <T,>(test: (pane: (typeof panes)[number]) => T) => (panes.find((p) => p.id === tab.activePaneId && test(p)) ?? panes.find(test))?.id
  const open = first((p) => p.content.kind === 'browser')
  const beside = first((p) => p.content.kind === 'terminal' && isAgent(p.content.terminalId))
  return { ...(open ? { open } : {}), ...(beside ? { beside } : {}) }
}

/** What is left of a page when a comment was sent. Another element may have been picked since. */
export const afterSend = <P extends { pick: { element: { id: string } } | null }>(page: P, sentId: string) =>
  ({ sending: false, error: '', ...(page.pick?.element.id === sentId ? { pick: null, comment: '' } : {}) })
/** Where an element is from, once the page has gone elsewhere. Its address never has a query. */
export function pickedFrom(from: string, now: string): string | null {
  if (!URL.canParse(now)) return shownAddress(from)
  const { origin, pathname } = new URL(now)
  return origin + pathname === from ? null : shownAddress(from)
}

export type PageFailure = { title: string; text: string; url: string }
/** Codes are those of Chromium's net errors. */
export function pageFailure(code: number, description: string, url: string): PageFailure {
  const host = hostOf(url) || 'The page'
  const local = URL.canParse(url) && isLoopback(new URL(url).hostname)
  const say = (title: string, text: string) => ({ title, text, url })
  if (local && code === -102) return say(`Nothing is running at ${host}`, 'Start the server, then retry.')
  if (code === -105 || code === -137) return say(`${host} was not found`, 'Check the address and your connection.')
  if (code === -106) return say('You are offline', 'Connect to the internet, then retry.')
  if (code === -7 || code === -118) return say(`${host} took too long`, 'It may be busy or out of reach.')
  if (code === -102) return say(`${host} refused the connection`, 'It may be down.')
  if (code === -100 || code === -101 || code === -324) return say(`${host} closed the connection`, 'It sent no page.')
  if (code <= -200 && code > -300) return say(`${host} is not secure`, 'Its certificate is not valid, so Hive did not open it.')
  return say(`${host} did not load`, pageText(description) || 'Something went wrong.')
}

/** The component when the page tells, and else its tag. */
export function pickedName({ component, tag, name, rect }: PickedElement): { title: string; detail: string } {
  const own = component?.names[0]
  const called = name ? `“${pageText(name, 60)}”` : ''
  return {
    title: pageText(own ?? `<${tag}>`, 80),
    detail: [[own && pageText(tag, 40), called].filter(Boolean).join(' '), `${Math.round(rect.width)} × ${Math.round(rect.height)}`].filter(Boolean).join(' · ')
  }
}

/** The agent used last, then one that shares the tab with the page, then whoever is free. Empty when nobody is. */
export function pointTarget(choices: { id: string; disabled: boolean }[], last: string | null | undefined, tab: readonly string[]) {
  const free = (id: string | null | undefined) => choices.some((c) => c.id === id && !c.disabled)
  return [last, ...tab].find(free) ?? choices.find((c) => !c.disabled)?.id ?? ''
}

export function terminalInSight(layout: WorktreeLayout | undefined, expanded: string | null, terminalId: string): boolean {
  const tab = layout?.tabs.find((t) => t.id === layout.activeTabId)
  return !!tab && leaves(tab.root).some((p) => p.content.kind === 'terminal' && p.content.terminalId === terminalId && (expanded !== tab.id || p.id === tab.activePaneId))
}
