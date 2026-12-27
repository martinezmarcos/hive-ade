import { watchSnapshot, type LoadFailure } from './snapshot'
import { create } from 'zustand'
import type { Account, AccountUsage, ProviderId, SignInState, UsageWindow } from '@shared/contract'
import { ask } from '../components/Dialogs'
import { hive } from '../api'
import { data, report } from './data'
import { adoptBeside, restartAgent } from './layout'
import { showSession } from './projects'
import { accountSwitchTerminals } from './accountRules'
import { useHarnesses } from './harnesses'

export type SignIn = { id: string; state: SignInState }
export const useAccounts = create<{
  accounts: Account[]
  usage: AccountUsage[]
  failure: LoadFailure | null
  loaded: boolean
  signIns: Partial<Record<ProviderId, SignIn>>
}>(() => ({ accounts: [], usage: [], loaded: false, failure: null, signIns: {} }))

export function connectAccounts() {
  let live = true
  const seen = { usage: false }
  const off = [
    watchSnapshot<Account[]>(
      listener => hive.on('accounts.changed', listener),
      () => hive.accounts.list(),
      accounts => useAccounts.setState({ accounts, loaded: true, failure: null }),
      failure => useAccounts.setState({ failure })
    ),
    hive.on('usage.changed', (usage) => {
      seen.usage = true
      useAccounts.setState({ usage })
    }),
    hive.on('accounts.signIn', ({ signInId, provider, state }) => {
      const over = state.phase === 'done' || state.phase === 'cancelled'
      useAccounts.setState((s) => ({ signIns: { ...s.signIns, [provider]: over ? undefined : { id: signInId, state } } }))
    }),
    hive.on('terminal.opened', adoptBeside),
    hive.on('terminal.reveal', ({ worktreeId, terminalId }) => void showSession(worktreeId, terminalId).catch(report))
  ]
  hive.usage.list().then((usage) => {
    if (live && !seen.usage) useAccounts.setState({ usage })
  }, report)
  return () => {
    live = false
    off.forEach((stop) => stop())
  }
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Agents that are open keep their login until they restart, so the user says what happens to them. */
export async function switchAccount(account: Account) {
  const { onSwitch } = data().settings.accounts
  const { managed: open, shells, unknownShells } = accountSwitchTerminals(data().terminals, account, useHarnesses.getState().harnesses)
  const count = open.length + shells.length
  let restart = onSwitch === 'restart'
  if (count && onSwitch === 'ask') {
    const busy = open.filter(t => t.agent!.state === 'working').length
    const messages = [plural(count, 'open agent') + ' will stay on the previous account until restarted.']
    const interrupted: string[] = []
    if (busy) interrupted.push(plural(busy, 'managed agent') + ' at work')
    if (shells.length) interrupted.push('agents you started in shells and any work they are doing')
    if (interrupted.length) messages.push('Restarting interrupts ' + interrupted.join(' and ') + '.')
    messages.push(account.provider === 'claude' ? 'Conversations go on where they were.' : 'Restarting begins a new conversation.')
    if (unknownShells.length) messages.push(plural(unknownShells.length, 'agent') + ' with a manually chosen login ' +
      (unknownShells.length === 1 ? 'keeps its account.' : 'keep their accounts.'))
    const answer = await ask({
      title: 'Switch to ' + account.label + '?',
      message: messages.join(' '),
      submit: 'Switch and restart',
      other: 'Only switch'
    })
    if (!answer) return
    restart = answer.choice !== 'other'
  }
  await hive.accounts.setActive(account.id)
  if (restart) {
    let firstError: { error: unknown } | undefined
    const actions = [
      ...open.map(t => () => restartAgent(t, account.provider !== 'codex')),
      ...shells.map(t => () => hive.terminals.useAccount(t.id))
    ]
    for (const action of actions) {
      try {
        await action()
      } catch (error) {
        firstError ??= { error }
      }
    }
    if (firstError) throw firstError.error
  }
}

export const shownPercent = (w: UsageWindow) =>
  Math.round(data().settings.accounts.usageDisplay === 'remaining' ? 100 - w.usedPercent : w.usedPercent)
export const levelOf = (w: UsageWindow) => (w.usedPercent >= 95 ? 'full' : w.usedPercent >= 80 ? 'high' : '')
export function untilReset(w: UsageWindow, now: number) {
  if (w.resetsAt === null) return ''
  const minutes = Math.round((w.resetsAt - now) / 60_000)
  if (minutes <= 0) return 'Resets now'
  const days = Math.floor(minutes / 1440),
    hours = Math.floor((minutes % 1440) / 60)
  return 'Resets in ' + (days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`)
}
