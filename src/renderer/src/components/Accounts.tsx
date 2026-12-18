import { LoadNote } from './LoadNote'
import { useEffect, useState } from 'react'
import type { Account, AccountUsage, ProviderId } from '@shared/contract'
import { hive } from '../api'
import { levelOf, shownPercent, switchAccount, untilReset, useAccounts, type SignIn } from '../state/accounts'
import { run, useData } from '../state/data'
import { showView, useView } from '../state/view'
import { selected } from '../state/projects'
import { useLayouts } from '../state/layout'
import { leaves } from '../state/tree'
import { usageAccounts } from '../state/accountRules'
import { AgentMark } from './AgentMark'
import { ask } from './Dialogs'
import { Icon, Tool } from './Icons'
import { ago } from '../state/time'
import { Menu } from './Menu'
import { ScrollArea } from './ScrollArea'

const PROVIDERS: { id: ProviderId; name: string; several: boolean }[] = [
  { id: 'claude', name: 'Claude Code', several: true },
  { id: 'codex', name: 'Codex', several: true },
  { id: 'antigravity', name: 'Antigravity', several: false }
]

function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function Accounts() {
  const { accounts, usage, loaded, failure, signIns } = useAccounts()
  const agents = useData((s) => s.agents)
  const now = useNow()
  const loading = usage.some((u) => u.status === 'loading')
  const shown = PROVIDERS.filter((p) => accounts.some((a) => a.provider === p.id) || (p.several && agents.some((a) => a.id === p.id && a.binaryPath)))
  return (
    <main className="view" aria-label="Accounts">
      <header className="view-head">
        <h1>Accounts</h1>
        <span className="spacer" />
        <Tool icon="refresh" title="Refresh usage" className={loading ? 'busy' : ''} disabled={loading} onClick={() => run(hive.usage.refresh())} />
      </header>
      <ScrollArea className="view-scroll">
        <div className="view-column">
          <p className="view-lead">
            New agents and terminals start with the account in use. You sign in through each agent’s own page, so Hive never sees your password or keys.
          </p>
          {!loaded && <LoadNote failure={failure} loading="Loading accounts…" />}
          {loaded && !shown.length && <p className="view-note">Install Claude Code or Codex to see its accounts here.</p>}
          {shown.map((p) => {
            const own = accounts.filter((a) => a.provider === p.id)
            const signIn = signIns[p.id]
            return (
              <section key={p.id} className="provider" aria-label={p.name}>
                <h2 className="view-section">
                  <AgentMark agent={p.id} size={16} />
                  {p.name}
                  <span className="spacer" />
                  {p.several && (
                    <button disabled={!!signIn && signIn.state.phase !== 'failed'} onClick={() => run(hive.accounts.startSignIn(p.id))}>
                      <Icon name="add" size={14} />
                      Add account
                    </button>
                  )}
                </h2>
                <ul className="connections">
                  {own.map((a) => (
                    <Row key={a.id} account={a} usage={usage.find((u) => u.accountId === a.id)} now={now} />
                  ))}
                  {signIn && <SigningIn signIn={signIn} provider={p.id} />}
                </ul>
              </section>
            )
          })}
        </div>
      </ScrollArea>
    </main>
  )
}

function Row({ account: a, usage, now }: { account: Account; usage: AccountUsage | undefined; now: number }) {
  const rename = async () => {
    const values = await ask({
      title: 'Rename account',
      message: 'Only the name shown in Hive changes. Leave it empty to use the email.',
      submit: 'Save',
      fields: [{ name: 'label', label: 'Name', value: a.label, optional: true }]
    })
    if (values) await hive.accounts.rename(a.id, values.label!)
  }
  const remove = async () => {
    if (await ask({ title: `Remove ${a.label}?`, message: 'Hive signs it out on this computer. The account itself stays.', submit: 'Remove', danger: true }))
      await hive.accounts.remove(a.id)
  }
  const out = a.status === 'signed-out'
  return (
    <li className={out ? 'signed-out' : ''}>
      <div className="connection">
        <span>
          <strong title={a.label}>{a.label}</strong>
          <small>
            {[a.email !== a.label && a.email, a.plan, a.kind === 'system' && 'Your usual login', out && 'Signed out'].filter(Boolean).join(' · ')}
          </small>
        </span>
        {a.active ? (
          <em className="in-use">
            <Icon name="check" size={13} />
            In use
          </em>
        ) : (
          <button disabled={out} onClick={() => run(switchAccount(a))}>
            Use
          </button>
        )}
        <Menu title={'Manage ' + a.label}>
          <button onClick={() => run(rename())}>Rename</button>
          {a.kind === 'managed' && <button onClick={() => run(remove())}>Remove</button>}
        </Menu>
      </div>
      {!!usage?.windows.length && (
        <dl className="meters">
          {usage.windows.map((w) => (
            <div key={w.id} className={levelOf(w)}>
              <dt>{w.label}</dt>
              <dd>
                <i role="meter" aria-label={w.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={shownPercent(w)}>
                  <b style={{ width: shownPercent(w) + '%' }} />
                </i>
                <span>{shownPercent(w)}%</span>
                <small>{untilReset(w, now)}</small>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {usage?.message && (
        <p className="view-note">
          {usage.message}
          {usage.status === 'error' && usage.updatedAt && ` Last read ${ago(usage.updatedAt)} ago.`}
        </p>
      )}
    </li>
  )
}

function SigningIn({ signIn: { id, state }, provider }: { signIn: SignIn; provider: ProviderId }) {
  const failed = state.phase === 'failed'
  const close = () =>
    failed ? useAccounts.setState((s) => ({ signIns: { ...s.signIns, [provider]: undefined } })) : run(hive.accounts.cancelSignIn(id))
  const url = state.phase === 'waiting-browser' ? state.url : null
  return (
    <li>
      <div className="connection" role="status">
        <span>
          <strong>{failed ? 'Could not sign in' : 'Finish in your browser'}</strong>
          <small>{state.phase === 'failed' ? state.message : 'The account appears here when you are done.'}</small>
        </span>
        {url && <button onClick={() => run(hive.system.openExternal(url))}>Open page</button>}
        <button onClick={close}>{failed ? 'Dismiss' : 'Cancel'}</button>
      </div>
      {state.phase === 'waiting-browser' && state.code && (
        <p className="view-note">
          Code: <kbd>{state.code}</kbd>
        </p>
      )}
    </li>
  )
}

/** Usage of the active accounts, overridden by the focused terminal's login. */
export function UsageStatus() {
  const { accounts, usage } = useAccounts()
  const { usageInStatusBar, usageDisplay } = useData((s) => s.settings.accounts)
  const view = useView(s => s.view)
  const worktree = useData(s => selected(s)?.id)
  const terminalId = useLayouts(s => {
    if (view !== 'work' || !worktree) return undefined
    const layout = s.byId[worktree]
    const tab = layout?.tabs.find(t => t.id === layout.activeTabId)
    const content = tab && leaves(tab.root).find(p => p.id === tab.activePaneId)?.content
    return content?.kind === 'terminal' ? content.terminalId : undefined
  })
  const focused = useData(s => s.terminals.find(t => t.id === terminalId))
  const now = useNow()
  if (!usageInStatusBar) return null
  return usageAccounts(accounts, focused).map(({ provider, account, active, different }) => {
    const windows = account ? usage.find(u => u.accountId === account.id)?.windows.slice(0, 2) ?? [] : []
    if (!different && !windows.length) return null
    const label = account?.label ?? 'Other login'
    const title = [
      account ? account.label : 'Hive does not manage that login.',
      ...windows.map(w => w.label + ': ' + shownPercent(w) + '% ' + usageDisplay + '. ' + untilReset(w, now)),
      different && (active ? 'New agents and terminals use ' + active.label + '.' : 'No account is in use for new agents and terminals.')
    ].filter(Boolean).join('\n')
    return <button key={provider} className="usage" title={title} onClick={() => showView('accounts')}>
      <AgentMark agent={provider} size={12} />
      {different && <span className="usage-account-name">{label}</span>}
      {windows.map(w => (
        <span key={w.id} className={'usage-window ' + levelOf(w)}>
          {w.label} <b>{shownPercent(w)}%</b>
        </span>
      ))}
    </button>
  })
}
