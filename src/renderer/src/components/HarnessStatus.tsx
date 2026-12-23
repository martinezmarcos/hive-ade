import type { HarnessChecks } from '@shared/contract'
import { checksLabel } from '../state/harnessRules'
import { Icon } from './Icons'

export function HarnessStatus({ checks, compact = false }: { checks?: HarnessChecks; compact?: boolean }) {
  const label = checksLabel(checks)
  if (!label) return null
  return <span className={'harness-status ' + checks + (compact ? ' compact' : '')} title={label} role="status" aria-label={label}>
    <Icon name={checks === 'running' ? 'clock' : checks === 'passed' ? 'check' : 'close'} size={13} />
    {!compact && <span>{label}</span>}
  </span>
}
