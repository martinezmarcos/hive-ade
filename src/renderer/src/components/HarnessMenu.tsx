import { teamSizeLabel } from '../state/harnessRules'
import { harnessAccounts } from '../state/accountRules'
import { useAccounts } from '../state/accounts'
import { run, useData } from '../state/data'
import { harnessesFor, useHarnesses } from '../state/harnesses'
import { addTerminal } from '../state/layout'
import { AgentMark } from './AgentMark'

export function HarnessMenu({ worktree, direction }: { worktree?: string; direction?: 'row' | 'column' }) {
  const state = useData()
  const harnesses = harnessesFor(worktree, useHarnesses(s => s.harnesses), state)
  const accounts = useAccounts(s => s.accounts)
  if (!worktree || !harnesses.length) return null
  return <>
    <hr />
    <div className="harness-menu-heading">Harnesses</div>
    {harnesses.flatMap(h => harnessAccounts(accounts, h).map(({ accountId, label }) =>
      <button key={h.id + ':' + (accountId ?? '')}
        onClick={() => run(addTerminal(worktree, 'claude', { harnessId: h.id, ...(direction ? { direction } : {}), ...(accountId ? { accountId } : {}) }))}>
        <AgentMark agent="claude" />{direction ? 'Split with ' : ''}{h.name}
        {(label || h.members.length > 0) && <small>{[teamSizeLabel(h), label].filter(Boolean).join(' · ')}</small>}
      </button>
    ))}
  </>
}
