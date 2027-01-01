import type { AgentId, ReviewTarget } from '@shared/contract'
import { useData } from '../state/data'
import { terminalIdentity } from '../state/terminalIdentity'
import { AgentMark } from './AgentMark'

export type AgentChoice = { id: string; label: string; agent: AgentId | undefined; state: string; disabled: boolean; target: ReviewTarget }

/** Who in a worktree can get a message: the agents at work in it, and a new one of each. */
export function useAgentTargets(worktree: string): AgentChoice[] {
  const { agents, terminals, settings } = useData()
  return [
    ...terminals.filter(t => t.worktreeId === worktree && (t.agent || t.shellAgent) && t.exitCode === null).map(t => {
      const identity = terminalIdentity(t, agents)
      return { id: t.id, label: identity.title ?? identity.name, agent: identity.agent, state: t.agent?.state ?? 'Shell agent', disabled: !!t.agent && !['idle', 'done'].includes(t.agent.state), target: { terminalId: t.id } }
    }),
    ...agents.filter(a => a.binaryPath && settings.agents[a.id].enabled).map(a => ({ id: 'new:' + a.id, label: 'New ' + a.name, agent: a.id, state: '', disabled: false, target: { agentId: a.id } }))
  ]
}

export function AgentTargets({ choices, selected, onSelect, busy }: { choices: AgentChoice[]; selected: string; onSelect: (id: string) => void; busy: boolean }) {
  if (!choices.length) return <p>No agents available.</p>
  return choices.map(c => <label className="review-target" key={c.id}>
    <input type="radio" name="agent" checked={selected === c.id} disabled={c.disabled || busy} onChange={() => onSelect(c.id)} />
    <AgentMark agent={c.agent} /><span title={c.label}>{c.label}</span><small>{c.state}{c.disabled ? ' · unavailable' : ''}</small>
  </label>)
}

/** Why the chosen one cannot get it now. */
export function TargetProblem({ choices, selected }: { choices: AgentChoice[]; selected: string }) {
  const target = choices.find(c => c.id === selected)
  if (!selected || target && !target.disabled) return null
  return <small role="status">{target ? target.label + ' is ' + target.state + '.' : 'The selected agent is unavailable.'}</small>
}
