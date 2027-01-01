import type { Session, WebContents, WebPreferences } from 'electron'
import { BROWSER_PARTITION } from '@shared/contract'
import { isLoopback, pageUrl } from '@shared/browser'

/** Writing plain text after a click, which every copy button needs and every browser allows. Reading is refused. */
const ALLOWED = 'clipboard-sanitized-write'
const USE_CHROMIUM = -3

/** What holds for every page, set before the first one loads. */
export function guardSession(session: Session, blocked: (page: WebContents) => void): void {
  // Sites refuse sign-ins from a browser they do not know, and need not learn who uses Hive.
  session.setUserAgent(session.getUserAgent().replace(/ (?:Hive|hive-ade|Electron)\/\S+/gi, ''))
  session.setPermissionRequestHandler((_page, permission, allow) => allow(permission === ALLOWED))
  session.setPermissionCheckHandler((_page, permission) => permission === ALLOWED)
  session.setDevicePermissionHandler(() => false)
  session.on('will-download', (event, _item, page) => {
    event.preventDefault()
    if (page) blocked(page)
  })
  // Local servers sign their own certificates. Nobody else can answer for this computer.
  session.setCertificateVerifyProc(({ hostname }, done) => done(isLoopback(hostname) ? 0 : USE_CHROMIUM))
  // The checks on navigation do not see an address the window itself asks for.
  session.protocol.handle('file', () => new Response(null, { status: 403 }))
}

/** Whether a `<webview>` may exist. Its attributes could ask for anything, so what matters is set here. */
export function guardAttach(preferences: WebPreferences, { partition, src }: Record<string, string>): boolean {
  delete preferences.preload
  delete preferences.enableBlinkFeatures
  Object.assign(preferences, {
    sandbox: true, contextIsolation: true, webSecurity: true, safeDialogs: true,
    nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, allowRunningInsecureContent: false,
    experimentalFeatures: false, webviewTag: false, plugins: false, navigateOnDragDrop: false,
    // It would download dictionaries nobody asked for.
    spellcheck: false
  } satisfies WebPreferences, {
    // What `allowpopups` sets, and it has no type. Without it links to a new tab do nothing, and `guardPage` never hears of them. It opens none.
    disablePopups: false
  })
  return partition === BROWSER_PARTITION && typeof src === 'string' && (src === 'about:blank' || pageUrl(src) !== null)
}

/** Runs at once. `executeJavaScript` of the page itself waits until everything has loaded, and by then another page may be there. */
export const inFrame = async (page: WebContents, code: string): Promise<unknown> => page.mainFrame.executeJavaScript(code)

const CLICK_MS = 1_000

/** What a page may not do by itself. */
export function guardPage(page: WebContents): void {
  const onlyWeb = (event: { preventDefault: () => void; url: string; isMainFrame: boolean }) => {
    if (event.isMainFrame && event.url !== 'about:blank' && !pageUrl(event.url)) event.preventDefault()
  }
  page.on('will-frame-navigate', onlyWeb)
  page.on('will-redirect', onlyWeb)
  // A page cannot hold the user back. Electron would stay on it without asking.
  page.on('will-prevent-unload', (event) => event.preventDefault())

  let pressedAt = 0
  page.on('input-event', (_event, { type }) => {
    if (type === 'mouseUp' || type === 'keyDown' || type === 'rawKeyDown') pressedAt = Date.now()
  })
  // A press on one page says nothing about the next.
  page.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => { if (isMainFrame && !isSameDocument) pressedAt = 0 })
  page.setWindowOpenHandler(({ url, postBody }) => {
    // Links to a new tab open here. Only after a press, as browsers ask of popups: a frame could send the page away otherwise.
    if (pageUrl(url) && !postBody && Date.now() - pressedAt < CLICK_MS) {
      pressedAt = 0
      // From inside the page. Opened by Hive, it would look typed by the user and take along cookies that other sites must not use.
      void inFrame(page, `location.href = ${JSON.stringify(url)}; 0`).catch(() => {})
    }
    return { action: 'deny' }
  })
  // Without these, Electron gives the page the first one it finds.
  page.on('select-client-certificate', (event, _url, _list, done) => {
    event.preventDefault()
    ;(done as unknown as () => void)()
  })
  page.on('select-bluetooth-device', (event, _devices, done) => {
    event.preventDefault()
    done('')
  })
}
