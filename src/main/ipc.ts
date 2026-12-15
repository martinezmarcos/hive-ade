import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import { HiveError, type HiveApi } from '@shared/contract'
import { CALL_CHANNEL, EVENT_NAMES, eventChannel, isMethod, type CallResult } from '@shared/contract/ipc'

/** Runs one renderer call against the backend and folds any failure into the envelope. */
export async function dispatch(api: HiveApi, namespace: unknown, method: unknown, args: unknown): Promise<CallResult> {
  if (!isMethod(namespace, method) || !Array.isArray(args)) {
    return { ok: false, code: 'invalid', message: 'Unknown call.' }
  }
  try {
    const target = (api as unknown as Record<string, Record<string, (...a: unknown[]) => Promise<unknown>>>)[namespace as string]!
    return { ok: true, value: await target[method as string]!(...args) }
  } catch (error) {
    if (error instanceof HiveError) return { ok: false, code: error.code, message: error.message }
    console.error(`[hive] ${String(namespace)}.${String(method)} failed`, error)
    return { ok: false, code: 'internal', message: 'Something went wrong. Details are in the log.' }
  }
}

/** Exposes the backend to this window only. Returns the cleanup. */
export function connectWindow(ipcMain: IpcMain, window: BrowserWindow, api: HiveApi): () => void {
  const trusted = (event: IpcMainInvokeEvent) =>
    event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame

  ipcMain.handle(CALL_CHANNEL, (event, namespace: unknown, method: unknown, args: unknown) =>
    trusted(event) ? dispatch(api, namespace, method, args) : { ok: false, code: 'invalid', message: 'Untrusted sender.' }
  )
  const unsubscribe = EVENT_NAMES.map((name) =>
    api.on(name, (payload) => {
      if (!window.isDestroyed()) window.webContents.send(eventChannel(name), payload)
    })
  )
  return () => {
    ipcMain.removeHandler(CALL_CHANNEL)
    for (const off of unsubscribe) off()
  }
}
