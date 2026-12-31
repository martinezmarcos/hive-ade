import type { AgentInfo, TerminalInfo } from '@shared/contract'

/** Presentation only: a detected shell agent never acquires managed-agent state. */
export function terminalIdentity(
  terminal: Pick<TerminalInfo, 'agent' | 'shellAgent' | 'title' | 'harness'> | undefined,
  agents: readonly Pick<AgentInfo, 'id' | 'name'>[]
) {
  const agent = terminal?.agent?.id ?? terminal?.shellAgent ?? undefined
  const agentName = agents.find(a => a.id === agent)?.name
  const name = terminal?.harness?.name ?? agentName ?? agent ?? 'Shell'
  // An agent without a subject yet gives its own name, which next to the face of a bot reads as another one.
  const title = terminal?.title === 'Shell' || (terminal?.harness && terminal.title === agentName) ? name : terminal?.title
  return { agent, name, title }
}
