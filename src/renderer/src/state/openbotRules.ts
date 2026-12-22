import type { OpenBotAgent, OpenBotRoutine, OpenBotState } from '@shared/contract'

export const openBotRowId = (id: string) => 'openbot:' + id
export const showsOpenBot = (state: OpenBotState | null) => !!state && state.status !== 'absent'
export const openBotAgents = (state: OpenBotState | null) =>
  state?.status === 'running' || state?.status === 'closed' ? state.agents : []

export function visibleOpenBotAgent(agent: OpenBotAgent, now: number) {
  return agent.state !== 'idle' && (agent.state !== 'done' || now - agent.since <= 86_400_000)
}

export function groupOpenBotAgents(agents: OpenBotAgent[], now: number) {
  return {
    active: agents.filter(a => visibleOpenBotAgent(a, now)),
    quiet: agents.filter(a => !visibleOpenBotAgent(a, now))
  }
}

export function nextRoutineRun(routine: OpenBotRoutine, now: number) {
  if (!routine.active) return { label: 'Paused', at: null }
  if (routine.nextRunAt === null) return { label: 'No next run', at: null }
  return { label: routine.nextRunAt < now ? 'Missed' : 'Next run', at: routine.nextRunAt }
}

export function routineTimezone(zone: string, local: string) {
  if (!zone || zone === local) return null
  try {
    const canonical = (timeZone: string) => Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone
    if (canonical(zone) === canonical(local)) return null
  } catch { /* Keep an unfamiliar timezone visible as written. */ }
  return zone
}

export function sidebarAgentState(agent: OpenBotAgent, closed: boolean) {
  const state = closed ? 'idle' : agent.state
  const unread = agent.unread
  const label = state === 'needs-input' ? 'Needs an answer' : state === 'working' ? 'Working' : state === 'failed' ? 'Failed' : 'Quiet'
  return { state, unread, label: [label, unread ? unread + ' unread' : ''].filter(Boolean).join(', ') }
}

export function orderSidebarAgents(agents: OpenBotAgent[], closed: boolean) {
  const rank = (agent: OpenBotAgent) => {
    const { state, unread } = sidebarAgentState(agent, closed)
    return state === 'needs-input' ? 0 : unread ? 1 : state === 'working' ? 2 : 3
  }
  return [...agents].sort((a, b) => rank(a) - rank(b) || b.since - a.since)
}

export function cutSidebarAgents(ordered: OpenBotAgent[], expanded: boolean, closed: boolean) {
  if (expanded) return ordered
  const important = ordered.filter(a => (!closed && a.state === 'needs-input') || a.unread > 0).length
  return ordered.slice(0, Math.min(8, Math.max(5, important)))
}
