import type { AgentState, Settings, TerminalInfo } from '@shared/contract'

export type Notice = { terminalId: string; worktreeId: string; title: string; body: string; silent: boolean }
type Deps = {
  settings: () => Settings
  focused: () => boolean
  nameOf: (agentId: NonNullable<TerminalInfo['agent']>['id']) => string
  placeOf: (worktreeId: string) => string | null
  show: (notice: Notice) => void
  keepAwake: (on: boolean) => void
}

/** Turns changes of agent state into notifications, and keeps the computer awake meanwhile if asked to. */
export class Attention {
  private states = new Map<string, AgentState>()
  private awake = false

  constructor(private readonly deps: Deps, open: TerminalInfo[]) {
    // What was already so before Hive started is not news.
    for (const { id, agent } of open) if (agent) this.states.set(id, agent.state)
  }

  changed({ id, worktreeId, title, agent }: TerminalInfo): void {
    if (!agent) return
    const before = this.states.get(id)
    this.states.set(id, agent.state)
    this.update()
    if (before === agent.state || (agent.state !== 'done' && agent.state !== 'needs-input')) return
    const { enabled, agentDone, agentNeedsInput, onlyWhenUnfocused, sound } = this.deps.settings().notifications
    const asks = agent.state === 'needs-input'
    if (!enabled || !(asks ? agentNeedsInput : agentDone) || (onlyWhenUnfocused && this.deps.focused())) return
    const name = this.deps.nameOf(agent.id)
    this.deps.show({
      terminalId: id, worktreeId, title: asks ? `${name} needs you` : `${name} is done`,
      body: [title === name ? null : title, this.deps.placeOf(worktreeId)].filter(Boolean).join(' · '), silent: !sound
    })
  }

  closed(terminalId: string): void {
    this.states.delete(terminalId)
    this.update()
  }

  update(): void {
    const on = this.deps.settings().general.keepAwakeWhileWorking && [...this.states.values()].includes('working')
    if (on === this.awake) return
    this.awake = on
    this.deps.keepAwake(on)
  }
}
