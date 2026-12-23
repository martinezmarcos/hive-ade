import { create } from 'zustand'
import type { Harness } from '@shared/contract'
import { hive } from '../api'
import { watchSnapshot, type LoadFailure } from './snapshot'
import type { useData } from './data'
import { fittingHarnesses } from './harnessRules'

export const useHarnesses = create<{ harnesses: Harness[]; loaded: boolean; failure: LoadFailure | null }>(() => ({
  harnesses: [], loaded: false, failure: null
}))

export function connectHarnesses() {
  return watchSnapshot(
    listener => hive.on('harnesses.changed', listener),
    () => hive.harnesses.list(),
    harnesses => useHarnesses.setState({ harnesses, loaded: true, failure: null }),
    failure => useHarnesses.setState({ failure })
  )
}

export function harnessesFor(worktreeId: string | undefined, harnesses: Harness[], { projects, agents, settings }: ReturnType<typeof useData.getState>) {
  const project = projects.find(p => p.worktrees.some(w => w.id === worktreeId))
  return fittingHarnesses(harnesses, project?.id, settings.agents.claude.enabled && agents.some(a => a.id === 'claude' && !!a.binaryPath))
}

