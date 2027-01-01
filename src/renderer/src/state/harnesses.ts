import { create } from 'zustand'
import { canBeBot, type BotAgent, type Harness } from '@shared/contract'
import { hive } from '../api'
import { watchSnapshot, type LoadFailure } from './snapshot'
import type { useData } from './data'
import { data } from './data'
import { fittingHarnesses } from './harnessRules'
import { addTerminal, adoptTerminal, loadLayout } from './layout'
import { focusPane, select, selected, showSession } from './projects'
import { showView } from './view'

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

export const agentReady = ({ agents, settings }: Pick<ReturnType<typeof useData.getState>, 'agents' | 'settings'>) => (id: BotAgent) => settings.agents[id].enabled && agents.some(a => a.id === id && canBeBot(a))

export function harnessesFor(worktreeId: string | undefined, harnesses: Harness[], { projects, agents, settings }: ReturnType<typeof useData.getState>) {
  const project = projects.find(p => p.worktrees.some(w => w.id === worktreeId))
  return fittingHarnesses(harnesses, project?.id, agentReady({ agents, settings }))
}

/** Where a bot starts when it has no conversation: here when it may, or else in its own project. */
export function placeForBot({ projectId }: Pick<Harness, 'projectId'>): string | null {
  const here = selected()
  const { projects } = data()
  if (here && (!projectId || projects.some(p => p.id === projectId && p.worktrees.some(w => w.id === here.id)))) return here.id
  return projects.find(p => p.id === projectId)?.worktrees[0]?.id ?? null
}

/** A new conversation with a bot in a worktree, and goes there. */
export async function startBot(bot: Harness, worktreeId: string) {
  await addTerminal(worktreeId, bot.agentId, { harnessId: bot.id })
  select(worktreeId)
  focusPane(worktreeId)
}

/** To the last conversation of the user with a bot, wherever it is. */
export async function openBot(bot: Harness) {
  // One that waits for an answer goes first, also when it works on a card or an automation.
  const asks = data().terminals.find(t => t.harness?.id === bot.id && t.exitCode === null && t.agent?.state === 'needs-input')
  const { id, worktreeId } = asks ?? await hive.harnesses.open(bot.id, placeForBot(bot))
  await loadLayout(worktreeId)
  adoptTerminal(worktreeId, id)
  showView('work')
  await showSession(worktreeId, id)
}
