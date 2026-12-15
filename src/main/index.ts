import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, Menu, session } from 'electron'
import { createBackend } from './backend'
import { connectWindow } from './ipc'

app.setName('Hive')
// The default menu would take Ctrl+W, Ctrl+R and the zoom keys before the renderer sees them.
if (process.platform !== 'darwin') Menu.setApplicationMenu(null)

const transparent = true
let window: BrowserWindow | null = null

function createWindow(): void {
  const created = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 760,
    minHeight: 480,
    show: false,
    frame: process.platform === 'darwin',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    transparent,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  window = created
  const disconnect = connectWindow(ipcMain, created, createBackend(() => window, transparent))

  // The window only ever shows our own page.
  created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  created.webContents.on('will-navigate', (event) => event.preventDefault())
  created.once('ready-to-show', () => created.show())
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
  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false))
    createWindow()
    app.on('activate', () => {
      if (!window) createWindow()
    })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
