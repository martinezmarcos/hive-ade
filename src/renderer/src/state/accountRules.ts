import type { Account, AgentId, ProviderId, TerminalInfo } from '@shared/contract'

export type UsageAccount = {
  provider: ProviderId
  account: Account | null
  active: Account | undefined
  different: boolean
}

/** One account per provider, using the login of the focused running agent where known. */
export function usageAccounts(accounts: Account[], terminal?: TerminalInfo): UsageAccount[] {
  const focused = terminal?.exitCode === null && terminal.agent?.state !== 'exited' ? terminal : undefined
  const preferred = focused?.agent?.id ?? focused?.shellAgent
  const login = focused?.agent ? focused.agent.accountId : focused?.shellAccountId
  const shellAgent = !focused?.agent && !!focused?.shellAgent
  const result: UsageAccount[] = []
  for (const provider of new Set(accounts.map(account => account.provider))) {
    const active = accounts.find(account => account.provider === provider && account.active)
    if (preferred === provider && (login != null || shellAgent)) {
      const account = accounts.find(account => account.provider === provider && account.id === login) ?? null
      result.push({ provider, account, active, different: account === null || account.id !== active?.id })
    } else if (active) {
      result.push({ provider, account: active, active, different: false })
    }
  }
  return result
}

export function accountSwitchTerminals(terminals: TerminalInfo[], account: Pick<Account, 'id' | 'provider'>) {
  const running = terminals.filter(terminal => terminal.exitCode === null)
  const shells = running.filter(terminal => !terminal.agent && terminal.shellAgent === account.provider)
  return {
    managed: running.filter(terminal => terminal.agent?.id === account.provider && terminal.agent.accountId !== account.id),
    shells: shells.filter(terminal => terminal.shellAccountId !== null && terminal.shellAccountId !== account.id),
    unknownShells: shells.filter(terminal => terminal.shellAccountId === null)
  }
}

/** The logins a new agent can start with, the one in use first. Empty when there is nothing to choose. */
export function accountChoices(accounts: Account[], agentId: AgentId): Account[] {
  const own = accounts.filter(account => account.provider === agentId && account.status === 'signed-in')
  return own.length < 2 ? [] : own.sort((a, b) => Number(b.active) - Number(a.active))
}
