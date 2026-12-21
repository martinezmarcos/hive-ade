import { create } from 'zustand'
import type { PullRequest, PullsState } from '@shared/contract'
import { hive } from '../api'
import { watchSnapshot, type LoadFailure } from './snapshot'

export const usePulls = create<{ state: PullsState | null; failure: LoadFailure | null }>(() => ({ state: null, failure: null }))

export function connectPulls() {
  let stop: (() => void) | undefined
  function read(request = () => hive.pulls.list()) {
    stop?.()
    stop = watchSnapshot(receive => hive.on('pulls.changed', receive), request,
      state => usePulls.setState({ state, failure: state.error ? { message: state.error, retry: refresh } : null }),
      failure => usePulls.setState({ failure }))
  }
  function refresh() {
    read(() => hive.pulls.refresh())
  }
  function visible() { if (!document.hidden) read() }
  read()
  const timer = setInterval(visible, 60_000)
  document.addEventListener('visibilitychange', visible)
  return () => { stop?.(); clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
}

export function rememberPull(pull: PullRequest) {
  usePulls.setState(({ state }) => ({
    state: { error: state?.error ?? null, updatedAt: state?.updatedAt ?? null,
      pulls: [...(state?.pulls ?? []).filter(p => p.projectId !== pull.projectId || p.number !== pull.number), pull] }
  }))
}
