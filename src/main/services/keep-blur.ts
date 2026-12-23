import type { BrowserWindow } from 'electron'

const WM_NCACTIVATE = 0x86

/**
 * Windows blurs only behind the window in use, and turns the others grey. It goes by the last word it had
 * on whether the frame is active, so saying yes after each loss of focus keeps the blur. The focus itself
 * does not change. Electron has no call for it. Null when the library does not load.
 */
export async function loadKeepBlur(): Promise<((window: BrowserWindow) => void) | null> {
  try {
    const { default: koffi } = await import('koffi')
    const send = koffi.load('user32.dll').func('intptr_t __stdcall SendMessageW(intptr_t window, uint32_t message, uintptr_t wParam, intptr_t lParam)')
    return (window) => {
      if (window.isDestroyed()) return
      // -1 leaves the frame as it is drawn.
      send(window.getNativeWindowHandle().readBigInt64LE(), WM_NCACTIVATE, 1, -1)
    }
  } catch (error) {
    console.error('[hive] the blur will stop without focus', error)
    return null
  }
}
