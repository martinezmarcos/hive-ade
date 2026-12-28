import type { HarnessInput } from '@shared/contract'
import { teamLeadLabel } from '../state/harnessRules'
import { useHarnesses } from '../state/harnesses'
import { BotFace } from './BotFace'

/** Who leads and who is led, at a glance. */
export function TeamLine({ team }: { team: HarnessInput }) {
  const bots = useHarnesses(s => s.harnesses)
  return <span className="harness-team-line" role="img" aria-label={teamLeadLabel(team)}>
    <span className="lead">Lead</span>{team.members.map((m, i) => {
      const bot = bots.find(b => b.id === m.botId)
      return <span key={i}>{bot && <BotFace face={bot.face} size={13} />}{bot?.name ?? m.name}</span>
    })}
  </span>
}
