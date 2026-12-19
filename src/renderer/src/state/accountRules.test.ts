import { expect, it } from 'vitest'
import type { Account, TerminalInfo } from '@shared/contract'
import { accountChoices, accountSwitchTerminals, usageAccounts } from './accountRules'

const account = (id: string, provider: Account['provider'], active: boolean): Account => ({
  id, provider, active, label: id, email: null, plan: null, kind: 'managed', status: 'signed-in'
})
const activeClaude = account('Claude Active', 'claude', true)
const otherClaude = account('Claude Other', 'claude', false)
const activeCodex = account('Codex Active', 'codex', true)
const accounts = [activeClaude, otherClaude, activeCodex]
const shell: TerminalInfo = {
  id: 'shell', worktreeId: 'w', title: 'Shell', cwd: '/', cols: 80, rows: 24,
  exitCode: null, agent: null, shellAgent: null, shellAccountId: null
}
const managed = (accountId: string | null): TerminalInfo => ({
  ...shell, id: 'managed', agent: { id: 'claude', state: 'working', since: 0, accountId }
})
const typed = (accountId: string | null): TerminalInfo => ({
  ...shell, shellAgent: 'claude', shellAccountId: accountId
})

it('keeps the active accounts when no running agent is focused or a managed agent has no account ID', () => {
  const expected = [
    { provider: 'claude', account: activeClaude, active: activeClaude, different: false },
    { provider: 'codex', account: activeCodex, active: activeCodex, different: false }
  ]
  for (const terminal of [undefined, shell, managed(null), { ...typed(otherClaude.id), exitCode: 1 },
    { ...shell, shellAgent: 'opencode' as const }]) {
    expect(usageAccounts(accounts, terminal)).toEqual(expected)
  }
})

it('uses the focused managed or typed agent’s real account while keeping other providers active', () => {
  for (const terminal of [managed(otherClaude.id), typed(otherClaude.id)]) {
    expect(usageAccounts(accounts, terminal)).toEqual([
      { provider: 'claude', account: otherClaude, active: activeClaude, different: true },
      { provider: 'codex', account: activeCodex, active: activeCodex, different: false }
    ])
  }
  expect(usageAccounts(accounts, typed(activeClaude.id))[0]?.different).toBe(false)
  expect(usageAccounts([ { ...activeClaude, active: false }, { ...otherClaude, active: true }, activeCodex ], typed(otherClaude.id))[0]?.different).toBe(false)
})

it('exposes an unmanaged typed login without using the active account’s percentages', () => {
  expect(usageAccounts(accounts, typed(null))).toEqual([
    { provider: 'claude', account: null, active: activeClaude, different: true },
    { provider: 'codex', account: activeCodex, active: activeCodex, different: false }
  ])
  expect(usageAccounts([activeCodex], typed(null))).toEqual([
    { provider: 'codex', account: activeCodex, active: activeCodex, different: false }
  ])
  expect(usageAccounts(accounts, { ...managed(null), shellAgent: 'claude', shellAccountId: otherClaude.id })[0]?.account).toBe(activeClaude)
})

it('separates managed restarts, typed restarts and manually chosen logins', () => {
  const open = managed(activeClaude.id)
  const otherShell = typed(activeClaude.id)
  const unknownShell = { ...typed(null), id: 'unknown' }
  const targetShell = { ...typed(otherClaude.id), id: 'target' }
  const exited = { ...typed(activeClaude.id), id: 'exited', exitCode: 0 }
  const codex = { ...shell, id: 'codex', shellAgent: 'codex' as const }
  expect(accountSwitchTerminals([open, otherShell, unknownShell, targetShell, exited, codex, shell], otherClaude)).toEqual({
    managed: [open],
    shells: [otherShell],
    unknownShells: [unknownShell]
  })
})

it('has no restartable agents when only manually chosen logins or target accounts are open', () => {
  const unknown = typed(null)
  expect(accountSwitchTerminals([unknown, managed(otherClaude.id), typed(otherClaude.id), shell], otherClaude)).toEqual({
    managed: [], shells: [], unknownShells: [unknown]
  })
})

it('offers accounts for a new agent only when there is something to choose', () => {
  expect(accountChoices([otherClaude, activeClaude, activeCodex], 'claude')).toEqual([activeClaude, otherClaude])
  expect(accountChoices(accounts, 'codex')).toEqual([])
  expect(accountChoices([activeClaude, { ...otherClaude, status: 'signed-out' }], 'claude')).toEqual([])
})
