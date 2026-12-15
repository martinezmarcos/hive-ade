import type { HiveEventName, HiveEvents } from '@shared/contract'

export type Emit = <E extends HiveEventName>(event: E, payload: HiveEvents[E]) => void

export function createEvents() {
  const listeners = new Map<HiveEventName, Set<(payload: never) => void>>()
  const emit: Emit = (event, payload) => {
    for (const listener of listeners.get(event) ?? []) (listener as (p: typeof payload) => void)(payload)
  }
  const on = <E extends HiveEventName>(event: E, listener: (payload: HiveEvents[E]) => void): (() => void) => {
    const set = listeners.get(event) ?? new Set()
    listeners.set(event, set)
    set.add(listener as (payload: never) => void)
    return () => void set.delete(listener as (payload: never) => void)
  }
  return { emit, on }
}
