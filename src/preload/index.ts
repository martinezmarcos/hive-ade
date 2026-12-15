import { contextBridge, ipcRenderer } from 'electron'
import { CALL_CHANNEL, EVENT_NAMES, eventChannel, type HiveBridge } from '@shared/contract/ipc'

const events = new Set<string>(EVENT_NAMES)

const bridge: HiveBridge = {
  call: (namespace, method, args) => ipcRenderer.invoke(CALL_CHANNEL, namespace, method, args),
  on: (event, listener) => {
    if (!events.has(event)) throw new Error(`Unknown event: ${event}`)
    const channel = eventChannel(event as (typeof EVENT_NAMES)[number])
    const handler = (_: unknown, payload: unknown) => listener(payload)
    ipcRenderer.on(channel, handler)
    return () => void ipcRenderer.off(channel, handler)
  }
}

contextBridge.exposeInMainWorld('hiveBridge', bridge)
