import { clipboard, dialog, shell, app, type BrowserWindow } from 'electron'
import { HiveError, type HiveApi } from '@shared/contract'
import { createFakeApi } from '@shared/fake'

/**
 * The backend the app runs on. `system` is real. Every other namespace is still the in-memory
 * fake and gets replaced build by build (see docs/PLAN.md).
 */
export function createBackend(window: () => BrowserWindow | null, transparentWindow: boolean): HiveApi {
  const requireWindow = () => {
    const current = window()
    if (!current) throw new HiveError('internal', 'The window is closed.')
    return current
  }
  return {
    ...createFakeApi({ delayMs: 0 }),
    system: {
      info: async () => ({
        platform: process.platform as 'linux' | 'darwin' | 'win32',
        appVersion: app.getVersion(),
        home: app.getPath('home'),
        transparentWindow
      }),
      pickFolder: async () => {
        const result = await dialog.showOpenDialog(requireWindow(), { properties: ['openDirectory', 'createDirectory'] })
        return result.canceled ? null : (result.filePaths[0] ?? null)
      },
      openExternal: async (url) => {
        const protocol = URL.canParse(url) ? new URL(url).protocol : ''
        if (protocol !== 'http:' && protocol !== 'https:') throw new HiveError('invalid', 'Only web links can be opened.')
        await shell.openExternal(url)
      },
      readClipboard: async () => clipboard.readText(),
      writeClipboard: async (text) => {
        if (typeof text !== 'string') throw new HiveError('invalid', 'Only text can be copied.')
        clipboard.writeText(text)
      },
      window: async (action) => {
        const current = requireWindow()
        if (action === 'close') current.close()
        else if (action === 'minimize') current.minimize()
        else if (current.isMaximized()) current.unmaximize()
        else current.maximize()
      }
    }
  }
}
