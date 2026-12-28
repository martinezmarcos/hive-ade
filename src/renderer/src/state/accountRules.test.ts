import { expect, it } from 'vitest'
import { HARNESS_PRESETS, type Account, type TerminalInfo } from '@shared/contract'
import { accountChoices, accountOptions, accountSwitchTerminals, harnessAccounts, usageAccounts } from './accountRules'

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

it('leaves agents whose harness has its own account out of a switch', () => {
  const harness = { ...HARNESS_PRESETS[0]!.input, id: 'h' }
  const open = { ...managed(activeClaude.id), harness: { id: 'h', name: 'H' } }
  expect(accountSwitchTerminals([open], otherClaude, [harness]).managed).toEqual([open])
  expect(accountSwitchTerminals([open], otherClaude, [{ ...harness, accountId: activeClaude.id }]).managed).toEqual([])
})

it('opens a harness with its own account, or offers all of them', () => {
  expect(harnessAccounts(accounts, { agentId: 'claude', accountId: null })).toEqual([activeClaude, otherClaude].map(a => ({ accountId: a.id, label: a.label })))
  expect(harnessAccounts([activeClaude], { agentId: 'claude', accountId: null })).toEqual([{}])
  expect(harnessAccounts(accounts, { agentId: 'claude', accountId: otherClaude.id })).toEqual([{ label: otherClaude.label }])
  expect(harnessAccounts(accounts, { agentId: 'claude', accountId: 'gone' })).toEqual([{ label: 'Account removed' }])
})

it('offers accounts for a harness only when there is something to choose, and keeps the saved one', () => {
  expect(accountOptions([activeClaude, activeCodex], null)).toEqual([])
  expect(accountOptions(accounts, null).map(o => o.value)).toEqual(['', activeClaude.id, otherClaude.id])
  expect(accountOptions(accounts, null)[0]!.label).toBe('The one in use (Claude Active)')
  expect(accountOptions([activeClaude, { ...otherClaude, status: 'signed-out' }], otherClaude.id).at(-1)).toEqual({ value: otherClaude.id, label: 'Claude Other (signed out)' })
  expect(accountOptions([activeClaude], 'gone').at(-1)).toEqual({ value: 'gone', label: 'Account removed' })
})
