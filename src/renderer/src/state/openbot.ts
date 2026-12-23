import { useEffect } from 'react'
import { create } from 'zustand'
import type { OpenBotState } from '@shared/contract'
import { hive } from '../api'
import { watchSnapshot, type LoadFailure } from './snapshot'
import { showView } from './view'

type Snapshot = { state: OpenBotState | null; loaded: boolean; failure: LoadFailure | null }
const useSnapshot = create<Snapshot>(() => ({ state: null, loaded: false, failure: null }))

export function makeOpenBotWatcher(
  api: Pick<typeof hive.openbot, 'watch' | 'unwatch'>,
  subscribe: (receive: (value: OpenBotState) => void) => () => void,
  update: (patch: Partial<Snapshot>) => void
) {
  let users = 0
  let stop: (() => void) | undefined
  let lifecycle: Promise<unknown> = Promise.resolve()
  function request<T>(call: () => Promise<T>) {
    const result = lifecycle.then(call)
    lifecycle = result.catch(() => {})
    return result
  }
  return function retain() {
    if (++users === 1) {
      update({ loaded: false, failure: null })
      stop = watchSnapshot(subscribe, () => request(() => api.watch()),
        state => update({ state, loaded: true, failure: null }),
        failure => update({ failure, loaded: true }))
    }
    let live = true
    return () => {
      if (!live) return
      live = false
      if (--users === 0) {
        stop?.()
        stop = undefined
        update({ loaded: false })
        void request(() => api.unwatch()).catch(() => {})
      }
    }
  }
}
const retain = makeOpenBotWatcher(hive.openbot, receive => hive.on('openbot.changed', receive), patch => useSnapshot.setState(patch))

export function useOpenBot(enabled = true) {
  const snapshot = useSnapshot()
  useEffect(() => enabled ? retain() : undefined, [enabled])
  return snapshot
}

export const useOpenBotCurrent = create<{ agentId: string | null; groupId: string | null }>(() => ({ agentId: null, groupId: null }))

type Reveal = { agentId: string; routineId: string | null; groupId?: never } | { groupId: string; agentId?: never; routineId: null }
export const useOpenBotReveal = create<{ target: Reveal | null }>(() => ({ target: null }))
export function clearOpenBotReveal(target: Reveal) {
  if (useOpenBotReveal.getState().target === target) useOpenBotReveal.setState({ target: null })
}
export function revealOpenBot(target: Reveal) {
  useOpenBotReveal.setState({ target })
  showView(target.routineId !== null ? 'automations' : 'flow')
}
export function connectOpenBotReveal() {
  return hive.on('openbot.reveal', revealOpenBot)
}
