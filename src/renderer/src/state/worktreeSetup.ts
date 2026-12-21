import type { WorktreeSetup } from '@shared/contract'

export function parseSetup(command: string, copy: string): WorktreeSetup {
  return { command: command.trim(), copy: copy.split(/\r?\n/).map(line => line.trim()).filter(Boolean) }
}

export function setupSummary(setup?: WorktreeSetup): string {
  const { command, copy } = parseSetup(setup?.command ?? '', setup?.copy.join('\n') ?? '')
  const actions = [
    command && `Run ${command.replace(/\s*\r?\n\s*/g, ' · ')}`,
    copy.length && `copy ${copy.join(', ')}`
  ].filter(Boolean)
  if (!actions.length) return 'No worktree setup configured.'
  const summary = actions.join(' and ')
  return summary[0]!.toUpperCase() + summary.slice(1) + '.'
}
