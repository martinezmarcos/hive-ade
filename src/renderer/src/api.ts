import { HiveError, type HiveApi } from '@shared/contract'
import { METHODS, type HiveBridge } from '@shared/contract/ipc'
import { createFakeApi } from '@shared/fake'

declare global {
  interface Window {
    /** Set by the preload. Missing in a plain browser. */
    hiveBridge?: HiveBridge
  }
}

export function createBridgeApi(bridge: HiveBridge): HiveApi {
  const api: Record<string, unknown> = {
    on: (event: string, listener: (payload: unknown) => void) => bridge.on(event, listener)
  }
  for (const [namespace, methods] of Object.entries(METHODS)) {
    api[namespace] = Object.fromEntries(
      Object.keys(methods).map((method) => [
        method,
        async (...args: unknown[]) => {
          const result = await bridge.call(namespace, method, args)
          if (result.ok) return result.value
          throw new HiveError(result.code, result.message)
        }
      ])
    )
  }
  return api as unknown as HiveApi
}

/** The whole UI talks to this and never to the bridge. In a plain browser it is the fake. */
export const hive: HiveApi = window.hiveBridge ? createBridgeApi(window.hiveBridge) : createFakeApi()

