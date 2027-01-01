import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { BROWSER_PARTITION } from '@shared/contract'
import { pageUrl } from '@shared/browser'
import { activatePane, connectView, focusActivePage, focusAddress, forgetPages, pageOf, pageReady, patchPage, renewPage, savePageUrl, useBrowser } from '../state/browser'
import { isActivePage, livePages, pageFailure, pagesIn, stillPending, type Corners } from '../state/browserRules'
import { useData } from '../state/data'
import { useLayouts } from '../state/layout'
import { selected } from '../state/projects'
import { view } from '../state/view'

/** A drawing for `npm run dev:web`, which the app is built without. */
const FakePage = import.meta.env.DEV ? lazy(() => import('./FakePage').then((m) => ({ default: m.FakePage }))) : null

/** The pane leaves a hole with this name, and the page lies over it. */
export const holeOf = (pageId: string) => '--page-' + pageId.replace(/[^a-z0-9-]/gi, '')

/** The part of Electron's `<webview>` that is used here. */
type Webview = HTMLElement & {
  getWebContentsId(): number
  loadURL(url: string): Promise<void>
  getTitle(): string
  canGoBack(): boolean
  canGoForward(): boolean
  goBack(): void
  goForward(): void
  reload(): void
  stop(): void
  setVisualZoomLevelLimits(min: number, max: number): Promise<void>
}
type PageEvent = Event & { url: string; title: string; isMainFrame: boolean; isInPlace: boolean; errorCode: number; errorDescription: string; validatedURL: string; details: { reason: string } }

const ABORTED = -3
/** A page that takes long to end may have a lot to show already. */
const SHOW_MS = 600
/** A page can change its title or its address without end, and each time draws the tabs again. */
const CALM_MS = 300
const BEAT_MS = 2_000
const HUNG_MS = 6_000

function Web({ pageId, url }: { pageId: string; url: string }) {
  const [painted, setPainted] = useState(false)
  const ref = useRef<Webview>(null)
  // Later addresses go through `loadURL`. Another `src` would load twice.
  const [src] = useState(url)
  useLayoutEffect(() => {
    const view = ref.current!
    const onPaint = () => setPainted(true)
    let disconnect: (() => void) | null = null
    let timer: ReturnType<typeof setTimeout>
    let calm: ReturnType<typeof setTimeout> | undefined
    let latest: { url?: string; title?: string } = {}
    const settle = () => {
      clearTimeout(calm)
      const { url: to, title } = latest
      calm = undefined
      latest = {}
      if (to) went(to)
      if (to || title !== undefined) patchPage(pageId, { ...(title !== undefined ? { title } : {}), ...(to ? arrows() : {}) })
    }
    const soon = (change: typeof latest) => {
      Object.assign(latest, change)
      calm ??= setTimeout(settle, CALM_MS)
    }
    // Electron does not tell when a page hangs. It answers this one also while it loads, and it changes nothing: it is how pages start.
    let asked: { at: number } | null = null
    const beat = setInterval(() => {
      const { arrived, crashed, hung, pending } = pageOf(pageId)
      if (!arrived || crashed || !useBrowser.getState().shown[pageId]) return void (asked = null)
      if (!asked) {
        const mine = (asked = { at: Date.now() })
        const answered = () => {
          if (asked !== mine) return
          asked = null
          if (pageOf(pageId).hung) patchPage(pageId, { hung: false })
        }
        view.setVisualZoomLevelLimits(1, 1).then(answered, answered)
      } else if (!hung && Date.now() - asked.at > HUNG_MS) {
        if (pending) renewPage(pageId, pending)
        else patchPage(pageId, { hung: true, picking: false })
      }
    }, BEAT_MS)
    const arrows = () => ({ back: view.canGoBack(), forward: view.canGoForward() })
    const went = (to: string) => {
      const kept = pageUrl(to)
      if (kept) savePageUrl(pageId, kept)
    }
    const on: Record<string, (e: PageEvent) => void> = {
      // Long before there is a page, which may never come.
      'did-attach': () => {
        disconnect ??= connectView(pageId, {
          id: () => view.getWebContentsId(),
          // What goes wrong arrives as `did-fail-load`.
          open: (to) => void view.loadURL(to).catch(() => {}),
          reload: () => view.reload(),
          stop: () => view.stop(),
          back: () => view.goBack(),
          forward: () => view.goForward(),
          focus: () => view.focus()
        })
      },
      'dom-ready': () => {
        onPaint()
        pageReady(pageId)
      },
      'did-start-loading': () => patchPage(pageId, { loading: true }),
      'did-stop-loading': () => {
        settle()
        const { arrived, failure, pending } = pageOf(pageId)
        const stopped = !arrived && !failure ? { failure: pageFailure(ABORTED, 'It stopped before there was a page.', pending ?? src) } : {}
        patchPage(pageId, { loading: false, pending: null, title: view.getTitle(), ...arrows(), ...stopped })
      },
      'did-start-navigation': (e) => { if (e.isMainFrame && !e.isInPlace) patchPage(pageId, { pending: stillPending(pageOf(pageId).pending, e.url) }) },
      'did-navigate': (e) => {
        timer ??= setTimeout(onPaint, SHOW_MS)
        // Of the page before.
        latest = {}
        asked = null
        went(e.url)
        patchPage(pageId, { failure: null, crashed: false, pending: null, arrived: true, ready: false, hung: false, ...arrows() })
      },
      'did-navigate-in-page': (e) => {
        if (!e.isMainFrame) return
        soon({ url: e.url })
      },
      'page-title-updated': (e) => soon({ title: e.title }),
      'did-fail-load': (e) => {
        if (e.isMainFrame && e.errorCode !== ABORTED) patchPage(pageId, { failure: pageFailure(e.errorCode, e.errorDescription, e.validatedURL), title: '', picking: false })
      },
      'render-process-gone': (e) => {
        if (e.details.reason !== 'clean-exit') patchPage(pageId, { crashed: true, loading: false, ready: false, hung: false, picking: false })
      },
      focus: () => activatePane(pageId)
    }
    for (const [name, listener] of Object.entries(on)) view.addEventListener(name, listener as (e: Event) => void)
    return () => {
      for (const [name, listener] of Object.entries(on)) view.removeEventListener(name, listener as (e: Event) => void)
      clearTimeout(timer)
      clearTimeout(calm)
      clearInterval(beat)
      disconnect?.()
    }
  }, [pageId])
  return <webview ref={ref as never} src={src} partition={BROWSER_PARTITION} data-painted={painted} />
}

function Page({ pageId, url, corners, embeds, dragging }: { pageId: string; url: string; corners: Corners | undefined; embeds: boolean; dragging: boolean }) {
  const covered = useBrowser((s) => !!s.pages[pageId]?.failure || !!s.pages[pageId]?.crashed)
  const focusFollowsMouse = useData((s) => s.settings.terminal.focusFollowsMouse)
  // This window does not hear of a pointer that gets to a page, but its pane below does.
  const waiting = useLayouts((s) => focusFollowsMouse && !isActivePage(Object.values(s.byId), pageId))
  const life = useBrowser((s) => s.pages[pageId]?.life ?? 0)
  const box = useRef<HTMLDivElement>(null)
  // Out of sight it keeps the size it had, or the page would fold up and unfold each time.
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (!corners) return
    const last = { width: 0, height: 0 }
    const observer = new ResizeObserver(([entry]) => {
      const { inlineSize, blockSize } = entry!.borderBoxSize[0]!
      if (inlineSize && blockSize) Object.assign(last, { width: inlineSize, height: blockSize })
    })
    observer.observe(box.current!)
    return () => {
      observer.disconnect()
      if (last.width) setSize(last)
    }
  }, [!corners])
  const shown = !!corners && !covered
  useLayoutEffect(() => {
    // It would go on getting what is typed.
    const focus = document.activeElement
    if (shown || !(focus instanceof HTMLElement) || !box.current!.contains(focus)) return
    // One that failed is still the pane in use. With the keys on nothing, closing it would close the agent beside it too.
    if (corners) focusAddress(pageId)
    else focus.blur()
  }, [shown])
  return (
    <div
      ref={box}
      className="browser-page"
      data-page={pageId}
      data-shown={shown}
      data-left={corners?.left}
      data-right={corners?.right}
      style={{ positionAnchor: holeOf(pageId), '--last-width': size.width + 'px', '--last-height': size.height + 'px', ...(dragging || waiting ? { pointerEvents: 'none' } : {}) } as CSSProperties}
    >
      {embeds ? <Web key={life} pageId={pageId} url={url} /> : FakePage && <Suspense><FakePage pageId={pageId} url={url} onFocus={() => activatePane(pageId)} /></Suspense>}
    </div>
  )
}

/**
 * Every page that is open, whatever is on screen. They live here and not in their panes because a `<webview>` that
 * leaves the document, or only moves in it, loads again.
 */
export function BrowserPages() {
  const layouts = useLayouts((s) => s.byId)
  const projects = useData((s) => s.projects)
  const embeds = useData((s) => s.system!.embedsPages)
  const shown = useBrowser((s) => s.shown)
  const open = useMemo(() => pagesIn(projects.flatMap((p) => p.worktrees.map((w) => layouts[w.id]))), [layouts, projects])
  const before = useRef<string[]>([])
  const live = livePages(before.current, open, Object.keys(shown))
  useLayoutEffect(() => {
    before.current = live
    forgetPages(open)
  })
  useEffect(() => {
    // The element does not always say when it gets the keyboard, but then this window has lost it to a page.
    const blur = () => {
      const page = document.activeElement?.closest<HTMLElement>('.browser-page')
      if (page) activatePane(page.dataset['page']!)
    }
    // A dialog gives the keyboard back to what had it, and cannot when that was a page.
    const closed = (e: FocusEvent) => {
      if ((e.target as Element).closest('dialog, [popover]')) requestAnimationFrame(() => {
        const worktree = selected()
        if (worktree && view() === 'work' && document.activeElement === document.body && !document.querySelector('dialog[open], :popover-open')) focusActivePage(worktree.id)
      })
    }
    window.addEventListener('blur', blur)
    document.addEventListener('focusout', closed)
    return () => {
      window.removeEventListener('blur', blur)
      document.removeEventListener('focusout', closed)
    }
  }, [])
  // A page would take the pointer from whatever is dragged over it.
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    const start = () => setDragging(true), end = () => setDragging(false)
    const events = { dragstart: start, dragend: end, drop: end, pointerdown: end }
    for (const [name, listener] of Object.entries(events)) window.addEventListener(name, listener, true)
    return () => { for (const [name, listener] of Object.entries(events)) window.removeEventListener(name, listener, true) }
  }, [])
  return live.map((id) => <Page key={id} pageId={id} url={open.get(id)!} corners={shown[id]} embeds={embeds} dragging={dragging} />)
}
