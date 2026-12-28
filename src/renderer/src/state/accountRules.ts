import type { Account, AgentId, Harness, BotAgent, HarnessInput, ProviderId, TerminalInfo } from '@shared/contract'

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

/** An agent whose harness has an account of its own is not among them: it would start with that one again. */
export function accountSwitchTerminals(terminals: TerminalInfo[], account: Pick<Account, 'id' | 'provider'>, harnesses: Harness[] = []) {
  const own = new Set(harnesses.filter(h => h.accountId).map(h => h.id))
  const running = terminals.filter(terminal => terminal.exitCode === null && !(terminal.harness && own.has(terminal.harness.id)))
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

const nameOf = (accounts: Account[], id: string) => {
  const account = accounts.find(a => a.id === id)
  return !account ? 'Account removed' : account.status === 'signed-out' ? `${account.label} (signed out)` : account.label
}

/** The ways to open a harness: with the account it has, or with any when it has none. Without an `accountId`, Hive decides. */
export function harnessAccounts(accounts: Account[], { accountId, agentId }: Pick<HarnessInput, 'accountId' | 'agentId'>): { accountId?: string; label?: string }[] {
  if (accountId) return [{ label: nameOf(accounts, accountId) }]
  const choices = accountChoices(accounts, agentId)
  return choices.length ? choices.map(a => ({ accountId: a.id, label: a.label })) : [{}]
}

/** For the account of a harness. Empty when there is nothing to choose. One that was saved stays, so opening it never changes it. */
export function accountOptions(accounts: Account[], chosen: string | null, agentId: BotAgent = 'claude'): { value: string; label: string }[] {
  const choices = accountChoices(accounts, agentId)
  if (!choices.length && !chosen) return []
  const active = accounts.find(a => a.provider === agentId && a.active)
  return [
    { value: '', label: active ? `The one in use (${active.label})` : 'The one in use' },
    ...choices.map(a => ({ value: a.id, label: a.label })),
    ...(chosen && !choices.some(a => a.id === chosen) ? [{ value: chosen, label: nameOf(accounts, chosen) }] : [])
  ]
}
