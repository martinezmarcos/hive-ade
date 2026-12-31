import type { AgentState, TerminalInfo } from '@shared/contract'
import { Icon } from './Icons'

const LABELS: Record<AgentState, string> = { starting: 'Starting', working: 'Working', 'needs-input': 'Needs you', done: 'Finished', idle: 'Idle', exited: 'Exited' }

/** What an agent is doing. An idle one has none, so that a mark always means something. */
export function StateMark({ state, checks, named = false }: { state: AgentState | null | undefined; checks?: TerminalInfo['checks']; named?: boolean }) {
  // The result of its checks has a mark of its own, that already says that it finished.
  if (!state || state === 'idle' || checks === 'running' || (checks && state === 'done')) return null
  return <span className={'state-mark ' + state} role="img" aria-label={LABELS[state]} title={LABELS[state]}>
    {state === 'done' ? <Icon name="check" size={13} /> : <i />}
    {named && <span>{LABELS[state]}</span>}
  </span>
}

/** A light that goes along the top edge of what is at work. */
export const WorkLight = () => <span className="work-light" aria-hidden="true" />

/** The one to show for several: what waits for the user goes first. */
export const topState = (states: (AgentState | null | undefined)[]): AgentState | null =>
  (['needs-input', 'working', 'starting', 'done'] as const).find(state => states.includes(state)) ?? null
