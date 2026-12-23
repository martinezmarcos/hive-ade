import { teamSizeLabel } from '../state/harnessRules'
import { accountChoices } from '../state/accountRules'
import { useAccounts } from '../state/accounts'
import { run, useData } from '../state/data'
import { harnessesFor, useHarnesses } from '../state/harnesses'
import { addTerminal } from '../state/layout'
import { AgentMark } from './AgentMark'

export function HarnessMenu({ worktree, direction }: { worktree?: string; direction?: 'row' | 'column' }) {
  const state = useData()
  const harnesses = harnessesFor(worktree, useHarnesses(s => s.harnesses), state)
  const accounts = accountChoices(useAccounts(s => s.accounts), 'claude')
  if (!worktree || !harnesses.length) return null
  return <>
    <hr />
    <div className="harness-menu-heading">Harnesses</div>
    {harnesses.flatMap(h => (accounts.length ? accounts : [undefined]).map(account =>
      <button key={h.id + ':' + (account?.id ?? '')}
        onClick={() => run(addTerminal(worktree, 'claude', { harnessId: h.id, ...(direction ? { direction } : {}), ...(account ? { accountId: account.id } : {}) }))}>
        <AgentMark agent="claude" />{direction ? 'Split with ' : ''}{h.name}
        {(account || h.members.length > 0) && <small>{[teamSizeLabel(h), account?.label].filter(Boolean).join(' · ')}</small>}
      </button>
    ))}
  </>
}
