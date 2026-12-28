import type { AgentId } from '@shared/contract'
import { chooseWorker, workerOf } from '../state/boardRules'
import { useData } from '../state/data'
import { fittingHarnesses } from '../state/harnessRules'
import { useHarnesses } from '../state/harnesses'
import { AgentMark } from './AgentMark'
import { BotFace } from './BotFace'
import { Choice } from './Choice'
import { Icon } from './Icons'

type Worker = { agentId: AgentId; harnessId: string | null }

/** Who does a task: an agent, or a bot that may work in that project. */
export function WorkerChoice({ worker, projectId, onChange, container }: { worker: Worker; projectId: string; onChange: (worker: Worker) => void; container?: Element | null }) {
  const { agents, settings } = useData()
  const bots = useHarnesses(s => s.harnesses)
  const usable = agents.filter(a => (a.binaryPath && settings.agents[a.id].enabled) || (!worker.harnessId && a.id === worker.agentId))
  const claude = settings.agents.claude.enabled && agents.some(a => a.id === 'claude' && !!a.binaryPath)
  const value = workerOf(worker)
  const options = [
    ...usable.map(a => ({ value: 'agent:' + a.id, label: a.name, icon: <AgentMark agent={a.id} size={14} /> })),
    ...fittingHarnesses(bots, projectId, claude).map(h => ({ value: 'harness:' + h.id, label: h.name, icon: <BotFace face={h.face} size={16} /> }))
  ]
  // What was chosen stays in sight when it cannot be chosen any more.
  if (!options.some(o => o.value === value)) options.push({ value, label: bots.find(h => h.id === worker.harnessId)?.name ?? 'Bot removed', icon: <Icon name="bot" size={14} /> })
  return <Choice label="Agent" container={container} value={value} options={options} onChange={v => onChange(chooseWorker(v))} />
}
