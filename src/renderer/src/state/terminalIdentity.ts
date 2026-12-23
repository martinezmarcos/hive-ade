import type { AgentInfo, TerminalInfo } from '@shared/contract'

/** Presentation only: a detected shell agent never acquires managed-agent state. */
export function terminalIdentity(
  terminal: Pick<TerminalInfo, 'agent' | 'shellAgent' | 'title' | 'harness'> | undefined,
  agents: readonly Pick<AgentInfo, 'id' | 'name'>[]
) {
  const agent = terminal?.agent?.id ?? terminal?.shellAgent ?? undefined
  const name = terminal?.harness?.name ?? agents.find(a => a.id === agent)?.name ?? agent ?? 'Shell'
  const title = terminal?.title === 'Shell' ? name : terminal?.title
  return { agent, name, title }
}
