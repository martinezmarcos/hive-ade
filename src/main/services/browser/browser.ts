import { randomBytes } from 'node:crypto'
import type { BrowserWindow, Session, WebContents } from 'electron'
import { z } from 'zod'
import { pageUrl, pickMessage } from '@shared/browser'
import { AGENT_IDS, HiveError, matchKey, type BrowserPick, type HiveApi, type KeyPlatform, type PickedElement, type ReviewTarget, type Settings } from '@shared/contract'
import { MAX_PROMPT } from '../agents'
import type { Emit } from '../events'
import type { Terminals } from '../terminals'
import { cleanTitle, parseComponent, parsePicked, parseRead, STYLE_KEYS } from './element'
import { componentAt, pickInPage, STOP_EVENT } from './in-page'
import { guardAttach, guardPage, guardSession, inFrame } from './partition'

/** Any world but that of the page's scripts. */
const PICK_WORLD = 1_100
const CLOSING_MS = 500
const ANSWER_MS = 3_000
const MARGIN = 8
const MAX_COMMENT = 20_000
const MAX_MESSAGE = 100_000
const THUMBNAIL = { width: 480, height: 320 }

const targetSchema: z.ZodType<ReviewTarget> = z.union([z.object({ terminalId: z.string().min(1).max(200) }), z.object({ agentId: z.enum(AGENT_IDS) })])

/** A page can hang, and then the rest goes on without this. */
const within = <T>(work: Promise<T>, ms: number): Promise<T | null> => {
  let timer: NodeJS.Timeout
  return Promise.race([work.catch(() => null), new Promise<null>((resolve) => { timer = setTimeout(resolve, ms, null) })]).finally(() => clearTimeout(timer))
}

type Deps = {
  /** Asked for with the first page, so nothing of it exists before. */
  session: () => Session
  emit: Emit
  settings: () => Settings
  platform: KeyPlatform
  saveImage: (png: Buffer) => Promise<string>
  terminals: { create: HiveApi['terminals']['create']; message: Terminals['message'] }
}

export class Browser {
  private guarded: Session | null = null
  /** Only pages that came in through `host`, by the id the window knows. */
  private readonly pages = new Map<number, WebContents>()
  /** Ends the pick of a page. */
  private readonly picks = new Map<number, () => void>()
  private readonly sending = new Set<string>()

  constructor(private readonly deps: Deps) {}

  private session(): Session {
    if (this.guarded) return this.guarded
    const session = this.deps.session()
    guardSession(session, (page) => {
      if (this.pages.get(page.id) === page) this.deps.emit('browser.downloadBlocked', { contentsId: page.id })
    })
    return (this.guarded = session)
  }

  /** Lets this window have pages. */
  host(window: BrowserWindow): void {
    window.webContents.on('will-attach-webview', (event, preferences, params) => {
      if (guardAttach(preferences, params)) this.session()
      else event.preventDefault()
    })
    window.webContents.on('did-attach-webview', (_event, page) => this.add(page))
  }

  private add(page: WebContents): void {
    const { id } = page
    this.pages.set(id, page)
    guardPage(page)
    page.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.isComposing) return
      const { key, code, control: ctrlKey, meta: metaKey, alt: altKey, shift: shiftKey } = input
      if (key === 'Escape' && !ctrlKey && !metaKey && !altKey && !shiftKey && this.picks.has(id)) {
        event.preventDefault()
        return this.picks.get(id)!()
      }
      const match = matchKey({ key, code, ctrlKey, metaKey, altKey, shiftKey }, { platform: this.deps.platform, focus: 'browser', ...this.deps.settings().shortcuts })
      if (!match) return
      event.preventDefault()
      this.deps.emit('browser.shortcut', { contentsId: id, ...match })
    })
    const end = () => this.picks.get(id)?.()
    page.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => { if (isMainFrame && !isSameDocument) end() })
    page.on('render-process-gone', end)
    page.once('destroyed', () => {
      this.pages.delete(id)
      end()
    })
  }

  private page(id: unknown): WebContents {
    const page = typeof id === 'number' ? this.pages.get(id) : undefined
    if (!page || page.isDestroyed()) throw new HiveError('not-found', 'That page is no longer open.')
    return page
  }

  private async read(page: WebContents): Promise<BrowserPick | null> {
    const { accent } = this.deps.settings().appearance
    const raw: unknown = await page.executeJavaScriptInIsolatedWorld(PICK_WORLD, [{ code: `(${pickInPage})(${JSON.stringify(accent)}, ${JSON.stringify(STYLE_KEYS)}, '${STOP_EVENT}', ${Date.now() + ANSWER_MS})` }])
    if (raw === null) return null
    const read = parseRead(raw)
    const url = pageUrl(page.getURL())
    if (!read || !url) throw new HiveError('internal', 'Hive could not read that element.')
    const { x, y } = z.object({ x: z.number(), y: z.number() }).catch({ x: 0, y: 0 }).parse(raw)
    const title = cleanTitle(page.getTitle())
    const shot = await within(this.capture(page, read), 5_000)
    const component = parseComponent(await within(inFrame(page, `(${componentAt})(${x}, ${y})`), 2_000))
    const place = new URL(url)
    place.search = place.hash = ''
    return {
      element: { ...read, id: randomBytes(8).toString('hex'), url: place.href, title, component, screenshot: shot?.path ?? null },
      thumbnail: shot?.thumbnail ?? null
    }
  }

  /** Rejects when the page does nothing at all, and never ends otherwise. */
  private async answers(page: WebContents): Promise<never> {
    if ((await within(inFrame(page, '1').then(() => true), ANSWER_MS)) === null) throw new HiveError('conflict', 'The page is not responding.')
    return new Promise<never>(() => {})
  }

  private async capture(page: WebContents, { rect, viewport }: Pick<PickedElement, 'rect' | 'viewport'>): Promise<{ path: string; thumbnail: string } | null> {
    const left = Math.max(0, rect.x - MARGIN), top = Math.max(0, rect.y - MARGIN)
    const right = Math.min(viewport.width, rect.x + rect.width + MARGIN), bottom = Math.min(viewport.height, rect.y + rect.height + MARGIN)
    if (right - left < 1 || bottom - top < 1) return null
    // All of it, because asking for a part needs the zoom of the window, of the page and of the display. The picture itself tells how large it came out.
    const whole = await page.capturePage()
    if (whole.isEmpty()) return null
    const scale = whole.getSize().width / viewport.width
    const x = Math.floor(left * scale), y = Math.floor(top * scale)
    const image = whole.crop({ x, y, width: Math.min(whole.getSize().width - x, Math.ceil((right - left) * scale)), height: Math.min(whole.getSize().height - y, Math.ceil((bottom - top) * scale)) })
    if (image.isEmpty()) return null
    const { width, height } = image.getSize()
    const ratio = Math.min(1, THUMBNAIL.width / width, THUMBNAIL.height / height)
    const small = ratio < 1 ? image.resize({ width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) }) : image
    return { path: await this.deps.saveImage(image.toPNG()), thumbnail: small.toDataURL() }
  }

  readonly api: HiveApi['browser'] = {
    pick: async (contentsId) => {
      const page = this.page(contentsId)
      if (!pageUrl(page.getURL())) throw new HiveError('invalid', 'Open a page first.')
      // Electron holds back what runs apart from the page's scripts until everything has loaded, which can be never.
      if (page.isLoadingMainFrame()) throw new HiveError('conflict', 'The page is still loading.')
      this.picks.get(contentsId)?.()
      let cancel!: () => void
      const cancelled = new Promise<null>((resolve) => { cancel = () => resolve(null) })
      this.picks.set(contentsId, cancel)
      try {
        // What runs in a page that closes fails a moment before Hive hears that it closed.
        const reading = Promise.race([this.read(page), this.answers(page)]).catch(async (error: unknown) => {
          await new Promise((resolve) => setTimeout(resolve, CLOSING_MS))
          throw error
        })
        return await Promise.race([cancelled, reading])
      } finally {
        // Another pick may have taken its place, and its box must stay.
        if (this.picks.get(contentsId) === cancel) {
          this.picks.delete(contentsId)
          // As an event, because it has to get there also while the next page loads.
          if (!page.isDestroyed()) void inFrame(page, `dispatchEvent(new Event('${STOP_EVENT}')); 0`).catch(() => {})
        }
      }
    },
    cancelPick: async (contentsId) => this.picks.get(contentsId)?.(),
    send: async (worktreeId, rawTarget, comment, rawElement) => {
      const element = parsePicked(rawElement)
      const target = targetSchema.safeParse(rawTarget).data
      if (!element || !target || typeof worktreeId !== 'string' || typeof comment !== 'string') throw new HiveError('invalid', 'That element is not valid. Pick it again.')
      if (!comment.trim()) throw new HiveError('invalid', 'Write what you want the agent to do.')
      const message = pickMessage(comment, element)
      if (comment.length > MAX_COMMENT || message.length > ('agentId' in target ? MAX_PROMPT : MAX_MESSAGE)) throw new HiveError('invalid', 'This comment is too long for one message.')
      if (this.sending.has(worktreeId)) throw new HiveError('conflict', 'A comment is being sent already.')
      this.sending.add(worktreeId)
      try {
        return 'agentId' in target
          ? { terminalId: (await this.deps.terminals.create({ worktreeId, agentId: target.agentId, cols: 120, rows: 32, prompt: message })).id, submitted: true }
          : { terminalId: target.terminalId, submitted: await this.deps.terminals.message(target.terminalId, worktreeId, message) }
      } finally {
        this.sending.delete(worktreeId)
      }
    },
    clearData: async () => {
      const session = this.session()
      await session.clearData()
      await session.clearAuthCache()
      // One that stays open would write its own back.
      for (const page of this.pages.values()) page.reload()
    }
  }
}
