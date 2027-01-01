import { create } from 'zustand'
import { HiveError, type ActionId, type BrowserPick, type ReviewTarget } from '@shared/contract'
import { typedAddress } from '@shared/browser'
import { hive } from '../api'
import { data } from './data'
import { activate, layoutFor, place, receiveTerminal, setLayout, useLayouts } from './layout'
import { showSession } from './projects'
import { afterSend, BLANK, browserPlace, type Corners, type PageFailure } from './browserRules'
import { leaves, paneOf, transform } from './tree'

/** What a page can be told, be it a `<webview>` or the drawing that stands in for one. */
export type PageView = {
  id: () => number
  open: (url: string) => void
  reload: () => void
  stop: () => void
  back: () => void
  forward: () => void
  focus: () => void
}
/** Said over the page for a moment. `stays` until it is closed. */
export type PageNote = { text: string; terminalId?: string; stays?: boolean }
export type PageState = {
  title: string
  /** What the user asked for and is not there yet. */
  pending: string | null
  loading: boolean
  back: boolean
  forward: boolean
  failure: PageFailure | null
  crashed: boolean
  /** It has shown some page. */
  arrived: boolean
  /** What it shows can be read. */
  ready: boolean
  hung: boolean
  /** Goes up when the element is thrown away for a new one. */
  life: number
  picking: boolean
  pick: BrowserPick | null
  comment: string
  sending: boolean
  /** Why the comment was not sent. */
  error: string
  note: PageNote | null
}
export const NEW_PAGE: PageState = {
  title: '', pending: null, loading: false, back: false, forward: false, failure: null, crashed: false,
  arrived: false, ready: false, hung: false, life: 0, picking: false, pick: null, comment: '', sending: false, error: '', note: null
}
/** Apart from the panes, which come and go with their tab. */
export const useBrowser = create<{
  pages: Record<string, PageState>
  /** Pages with their pane on screen, and the corners of the frame they fill. */
  shown: Record<string, Corners>
  /** Agents with a comment in their message box that waits for Enter. */
  drafts: Record<string, true>
}>(() => ({ pages: {}, shown: {}, drafts: {} }))
export const pageOf = (pageId: string) => useBrowser.getState().pages[pageId] ?? NEW_PAGE
export function patchPage(pageId: string, patch: Partial<PageState>) {
  useBrowser.setState((s) => ({ pages: { ...s.pages, [pageId]: { ...(s.pages[pageId] ?? NEW_PAGE), ...patch } } }))
}
export function showPage(pageId: string, corners: Corners) {
  useBrowser.setState((s) => ({ shown: { ...s.shown, [pageId]: corners } }))
  return () => {
    // Nobody can click it any more.
    cancelPick(pageId)
    useBrowser.setState((s) => {
      const { [pageId]: _, ...shown } = s.shown
      return { shown }
    })
  }
}
export function forgetPages(open: ReadonlyMap<string, string>) {
  const { pages } = useBrowser.getState()
  if (Object.keys(pages).some((id) => !open.has(id))) useBrowser.setState({ pages: Object.fromEntries(Object.entries(pages).filter(([id]) => open.has(id))) })
}
export const clearDraft = (terminalId: string) => useBrowser.setState((s) => {
  const { [terminalId]: _, ...drafts } = s.drafts
  return { drafts }
})

const views = new Map<string, PageView>()
export const addresses = new Map<string, HTMLInputElement>()
/** Ready to type another one, also when the keyboard was there already. */
export function focusAddress(pageId: string) {
  addresses.get(pageId)?.focus()
  addresses.get(pageId)?.select()
}
let awaited: string | null = null
/** When a page can be told things. */
export function connectView(pageId: string, view: PageView) {
  views.set(pageId, view)
  return () => void (views.get(pageId) === view && views.delete(pageId))
}
/** When there is something to see. It takes the keyboard if that was asked for before. */
export function pageReady(pageId: string) {
  patchPage(pageId, { arrived: true, ready: true })
  const view = views.get(pageId)
  if (view && awaited === pageId && useBrowser.getState().shown[pageId]) {
    const focus = document.activeElement
    if (!focus || focus === document.body || focus === addresses.get(pageId)) view.focus()
  }
  if (awaited === pageId) awaited = null
}
/** The user is in its address bar again. */
export const keepKeyboard = (pageId: string) => { if (awaited === pageId) awaited = null }

const urlOf = (pageId: string) => {
  for (const layout of Object.values(useLayouts.getState().byId))
    for (const tab of layout.tabs) for (const { content } of leaves(tab.root)) if (content.kind === 'browser' && content.pageId === pageId) return content.url
  return BLANK
}
/** Where the page is, for when Hive opens again. */
export function savePageUrl(pageId: string, url: string) {
  for (const [id, layout] of Object.entries(useLayouts.getState().byId)) {
    const tabs = layout.tabs.map((tab) => {
      const root = transform(tab.root, (n) => n.type === 'leaf' && n.content.kind === 'browser' && n.content.pageId === pageId && n.content.url !== url ? { ...n, content: { ...n.content, url } } : n)!
      return root === tab.root ? tab : { ...tab, root }
    })
    if (tabs.some((tab, i) => tab !== layout.tabs[i])) return setLayout(id, { ...layout, tabs })
  }
}

/** Makes the pane of a page the active one. Nothing in the page reaches this window, so its element has to say. */
export function activatePane(pageId: string) {
  for (const [id, layout] of Object.entries(useLayouts.getState().byId)) for (const tab of layout.tabs) for (const pane of leaves(tab.root)) {
    if (pane.content.kind === 'browser' && pane.content.pageId === pageId && (tab.activePaneId !== pane.id || layout.activeTabId !== tab.id)) return activate(id, tab.id, pane.id)
  }
}

/** Gives the keyboard to the page, or to its address while there is nothing to see. */
export function focusPage(pageId: string) {
  const { failure, crashed, arrived } = pageOf(pageId)
  if (urlOf(pageId) === BLANK || failure || crashed) return focusAddress(pageId)
  const view = views.get(pageId)
  if (view && arrived) view.focus()
  else awaited = pageId
}
/** The same, when the active pane of that worktree is a page. */
export function focusActivePage(worktreeId: string) {
  const layout = layoutFor(worktreeId)
  const tab = layout?.tabs.find((t) => t.id === layout.activeTabId)
  const content = tab && leaves(tab.root).find((p) => p.id === tab.activePaneId)?.content
  if (content?.kind === 'browser') focusPage(content.pageId)
}
/** False when what was typed is no address. */
export function openAddress(pageId: string, typed: string): boolean {
  const url = typedAddress(typed)
  if (!url) return false
  openPage(pageId, url)
  return true
}
/** A page that hangs also holds on to where it is told to go, so its element has to go. */
export function renewPage(pageId: string, url: string) {
  // The page goes, and the keys it had would act on the whole tab until the new one is there.
  if (document.activeElement?.closest('.browser-page')?.getAttribute('data-page') === pageId) focusAddress(pageId)
  views.delete(pageId)
  savePageUrl(pageId, url)
  const { life, pick, comment, sending, error } = pageOf(pageId)
  patchPage(pageId, { ...NEW_PAGE, pick, comment, sending, error, pending: url, loading: true, life: life + 1 })
  awaited = pageId
}
export function openPage(pageId: string, url: string) {
  if (pageOf(pageId).hung) return renewPage(pageId, url)
  patchPage(pageId, { pending: url, note: null })
  const view = views.get(pageId)
  // The first address makes the page.
  if (view) view.open(url)
  else savePageUrl(pageId, url)
  awaited = null
  if (view && pageOf(pageId).arrived) view.focus()
  else awaited = pageId
}
export function reloadPage(pageId: string) {
  const { failure, hung, arrived } = pageOf(pageId)
  if (failure) openPage(pageId, failure.url)
  else if (hung || !arrived) openPage(pageId, urlOf(pageId))
  else views.get(pageId)?.reload()
}
export const stopPage = (pageId: string) => views.get(pageId)?.stop()
export const pageBack = (pageId: string) => views.get(pageId)?.back()
export const pageForward = (pageId: string) => views.get(pageId)?.forward()

export const canPoint = (pageId: string) => {
  const { failure, crashed, ready, hung, sending } = pageOf(pageId)
  return urlOf(pageId) !== BLANK && ready && !failure && !crashed && !hung && !sending
}
export async function point(pageId: string) {
  const view = views.get(pageId)
  if (!view || !canPoint(pageId)) return
  if (pageOf(pageId).picking) return cancelPick(pageId)
  // Another one can still be open, in the pane beside it.
  cancelPicks()
  view.focus()
  patchPage(pageId, { picking: true, note: null })
  try {
    const pick = await hive.browser.pick(view.id())
    patchPage(pageId, pick ? { picking: false, pick, error: '' } : { picking: false })
  } catch (error) {
    patchPage(pageId, { picking: false, note: { text: error instanceof HiveError ? error.message : String(error) } })
  }
}
function cancelPick(pageId: string) {
  const view = views.get(pageId)
  // It can fail only when the page has gone, and its pick with it.
  if (pageOf(pageId).picking && view) void hive.browser.cancelPick(view.id()).catch(() => {})
}
/** True when there was something to cancel. */
export function cancelPicks(): boolean {
  const picking = Object.entries(useBrowser.getState().pages).filter(([, page]) => page.picking)
  for (const [id] of picking) cancelPick(id)
  return picking.length > 0
}

/** Kept with the page, because the card comes and goes with its tab. `free` tells if the keyboard may be moved. */
export async function sendPick(worktreeId: string, pageId: string, target: ReviewTarget, label: string, free: () => boolean) {
  const { pick, comment } = pageOf(pageId)
  if (!pick || pageOf(pageId).sending) return
  patchPage(pageId, { sending: true, error: '' })
  try {
    const { terminalId, submitted } = await hive.browser.send(worktreeId, target, comment, pick.element)
    await receiveTerminal(worktreeId, terminalId)
    const moves = free()
    // Its box has the text, and only the user can send it from there.
    if (!submitted) useBrowser.setState((s) => ({ drafts: { ...s.drafts, [terminalId]: true } }))
    const note = submitted ? { text: `Sent to ${label}.`, terminalId } : moves ? null : { text: `Your comment waits in the message box of ${label}.`, terminalId, stays: true }
    patchPage(pageId, { ...afterSend(pageOf(pageId), pick.element.id), note })
    if (!moves) return
    if (submitted) focusPage(pageId)
    else await showSession(worktreeId, terminalId)
  } catch (e) {
    patchPage(pageId, { sending: false, error: e instanceof Error ? e.message : String(e) })
  }
}

/** `fresh` opens another one, also where there is one already. */
export async function openBrowser(worktreeId: string, { fresh = false, split = false } = {}) {
  const layout = layoutFor(worktreeId)
  const tab = layout?.tabs.find((t) => t.id === layout.activeTabId)
  const isAgent = (id: string) => data().terminals.some((t) => t.id === id && t.exitCode === null && (t.agent || t.shellAgent))
  const { open, beside } = browserPlace(tab, isAgent)
  if (open && !fresh && !split) {
    setLayout(worktreeId, { ...layout!, tabs: layout!.tabs.map((t) => (t === tab ? { ...t, activePaneId: open } : t)) })
    const pane = leaves(tab!.root).find((p) => p.id === open)!
    if (pane.content.kind === 'browser') focusAddress(pane.content.pageId)
    return
  }
  const target = split ? tab?.activePaneId : open ? undefined : beside
  await place(worktreeId, paneOf({ kind: 'browser', pageId: crypto.randomUUID(), url: BLANK }), tab && target ? { tabId: tab.id, paneId: target, direction: 'row' } : undefined)
  // Two things side by side are the point of it.
  if (target) useLayouts.setState({ expanded: null })
}

let pressed: Element | null = null
/** True while the mouse is down on something of that pane that takes the keyboard by itself. */
export const pressedControl = (pane: Element) => !!pressed && pane.contains(pressed) && !!pressed.closest('input, textarea, button, label, pre, .point-card')
function watchPresses() {
  const down = (e: Event) => { pressed = e.target as Element }
  const up = () => { pressed = null }
  window.addEventListener('pointerdown', down, true)
  for (const name of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(name, up, true)
  return () => {
    window.removeEventListener('pointerdown', down, true)
    for (const name of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(name, up, true)
  }
}

export function connectBrowser(shortcut: (match: { action: ActionId; digit: number | null }) => void) {
  const off = [
    watchPresses(),
    hive.on('browser.shortcut', ({ contentsId, ...match }) => {
      // It is for the page it was pressed in, even when the active pane is still another one.
      for (const [pageId, view] of views) if (view.id() === contentsId) activatePane(pageId)
      shortcut(match)
    }),
    hive.on('browser.downloadBlocked', ({ contentsId }) => {
      for (const [pageId, view] of views) if (view.id() === contentsId) patchPage(pageId, { note: { text: 'Downloads do not work here. Use your browser.' } })
    }),
    hive.on('terminal.changed', (t) => {
      if (t.agent?.state === 'working' && useBrowser.getState().drafts[t.id]) clearDraft(t.id)
    })
  ]
  return () => off.forEach((stop) => stop())
}
