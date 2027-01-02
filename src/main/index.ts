import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, Menu, nativeTheme, powerMonitor, screen, session } from 'electron'
import { createBackend, type Backend } from './backend'
import { connectWindow } from './ipc'

app.setName('Hive')
// Windows shows notifications only for an app it knows from its shortcut.
if (process.platform === 'win32') app.setAppUserModelId('dev.hive.ade')
// Development gets its own data, so it runs next to the installed Hive and cannot damage its projects.
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', join(app.getPath('appData'), 'Hive Dev'))
// Chromium only looks for the keyring on desktops it knows. Others, such as Hyprland, have one too.
if (process.platform === 'linux' && !/gnome|kde|xfce|unity|cinnamon|pantheon|deepin|ukui/i.test(process.env['XDG_CURRENT_DESKTOP'] ?? '')) {
  app.commandLine.appendSwitch('password-store', 'gnome-libsecret')
}
// The default menu would take Ctrl+W, Ctrl+R and the zoom keys before the renderer sees them.
if (process.platform !== 'darwin') Menu.setApplicationMenu(null)

/** After the page has loaded. Its first frame usually comes before that. */
const STUCK_MS = 3_000
const GPU_START_MS = 500

let backend: Backend | null = null
let window: BrowserWindow | null = null

function createWindow({ api, transparentWindow: transparent, paintsWallpaper, setMaterial, unfocused, moved, hostPages, refresh, shuttingDown }: Backend): void {
  const created = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 760,
    minHeight: 480,
    show: false,
    frame: process.platform === 'darwin',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    transparent,
    backgroundColor: transparent ? '#00000000' : '#141414',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // For the pages of the browser. `hostPages` says which ones, and they cannot have any of their own.
      webviewTag: true
    }
  })
  window = created
  setMaterial(created)
  const disconnect = connectWindow(ipcMain, created, api)

  hostPages(created)

  // The window only ever shows our own page. Others are in a `<webview>`, apart from it.
  created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  created.webContents.on('will-navigate', (event) => event.preventDefault())
  // Branches and changes may have moved while the user was elsewhere.
  created.on('focus', refresh)
  if (paintsWallpaper) {
    created.on('blur', () => unfocused(created))
    created.on('move', moved)
    created.on('resize', moved)
    created.on('restore', moved)
    screen.on('display-metrics-changed', moved)
    // The user may turn the transparency effects of Windows on or off.
    const themed = () => setMaterial(created)
    nativeTheme.on('updated', themed)
    created.once('closed', () => {
      screen.off('display-metrics-changed', moved)
      nativeTheme.off('updated', themed)
    })
  }
  // Windows tells the window, and not `powerMonitor`.
  created.on('session-end', shuttingDown)
  let shown = false
  const show = () => {
    shown = true
    created.show()
  }
  created.once('ready-to-show', show)
  // On Windows the process that draws now and then starts stuck. The window would never appear, and
  // showing it does not help. Chromium starts that process again when it ends, and then it draws. The
  // page still hears no key until it loads again.
  const unstick = (tries: number) => setTimeout(() => {
    if (shown || created.isDestroyed()) return
    if (!tries) return show()
    const gpu = app.getAppMetrics().find(({ type }) => type === 'GPU')
    console.error('[hive] nothing was drawn, starting the GPU process again')
    try {
      if (gpu) process.kill(gpu.pid)
    } catch {
      // It just ended by itself.
    }
    setTimeout(() => {
      if (!created.isDestroyed()) created.webContents.reload()
    }, GPU_START_MS)
    unstick(tries - 1)
  }, STUCK_MS)
  if (process.platform === 'win32') created.webContents.once('did-finish-load', () => unstick(2))
  created.once('closed', () => {
    disconnect()
    if (window === created) window = null
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void created.loadURL(devUrl)
  else void created.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  void app.whenReady().then(async () => {
    powerMonitor.on('shutdown', () => backend?.shuttingDown())
    // Only the microphone, for dictation, and only for our own page.
    session.defaultSession.setPermissionRequestHandler((contents, permission, allow, details) => {
      const types = 'mediaTypes' in details ? details.mediaTypes : undefined
      allow(permission === 'media' && contents === window?.webContents && types?.length === 1 && types[0] === 'audio')
    })
    const ready = (backend = await createBackend(() => window))
    createWindow(ready)
    app.on('activate', () => {
      if (!window) createWindow(ready)
    })
  })
  // Terminals keep running in the PTY host. Only Hive's own files need saving.
  app.on('will-quit', () => backend?.dispose())
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
