import type { HarnessInput } from '@shared/contract'
import { teamLeadLabel } from '../state/harnessRules'

/** Who leads and who is led, at a glance. */
export function TeamLine({ team }: { team: HarnessInput }) {
  return <span className="harness-team-line" role="img" aria-label={teamLeadLabel(team)}>
    <span className="lead">Lead</span>{team.members.map((m, i) => <span key={i}>{m.name}</span>)}
  </span>
}
