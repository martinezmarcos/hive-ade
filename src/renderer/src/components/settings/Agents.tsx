import { AGENT_IDS, DEFAULT_SETTINGS, type AgentId } from '@shared/contract'
import { run, settingsWrites, useData } from '../../state/data'
import { Choice, Toggle } from '../Choice'
import { ask } from '../Dialogs'
import { Environment } from './Environment'
import { Field, Row, TextField, titleCase } from './Fields'
import { formatArguments, splitArguments } from './arguments'

const EXAMPLES: Record<AgentId, string> = {
  claude: 'claude --dangerously-skip-permissions',
  codex: 'codex --dangerously-bypass-approvals-and-sandbox',
  antigravity: 'agy --dangerously-skip-permissions',
  opencode: 'opencode --auto'
}
const bypasses = (line: string[]) => line.some((part) => /^--(dangerously-.*|auto|yolo)$|(^|=)bypassPermissions$/.test(part))

function Agent({ id }: { id: AgentId }) {
  const agent = useData((s) => s.settings.agents[id])
  const info = useData((s) => s.agents.find((a) => a.id === id))
  const name = info?.name ?? titleCase(id)
  const save = (patch: Partial<typeof agent>) => void settingsWrites.update({ agents: { [id]: patch } })
  const row = (key: keyof typeof agent, label: string) => ({
    label,
    keywords: name + ' agents ' + key,
    reset:
      JSON.stringify(agent[key]) !== JSON.stringify(DEFAULT_SETTINGS.agents[id][key])
        ? () => save({ [key]: DEFAULT_SETTINGS.agents[id][key] })
        : undefined
  })
  return (
    <li className="setting-group">
      <h3>{name}</h3>
      <ul className="connections">
        <Row {...row('enabled', 'Enabled')} help={info?.version ?? info?.installHint}>
          <Toggle label={'Enable ' + name} on={agent.enabled} onChange={(enabled) => save({ enabled })} />
        </Row>
        <Row {...row('command', 'Command')}>
          <TextField
            label={name + ' command'}
            value={agent.command}
            placeholder="Found on PATH"
            limit={4096}
            save={(command) => save({ command })}
          />
        </Row>
        <Row {...row('args', 'Arguments')}>
          <TextField
            label={name + ' arguments'}
            value={formatArguments(agent.args)}
            save={(s) => save({ args: splitArguments(s) })}
          />
        </Row>
        <Row {...row('env', 'Environment variables')}>
          <Environment value={agent.env} save={(env) => save({ env })} />
        </Row>
        <Row
          {...row('permissions', 'Permissions')}
          warning={agent.permissions === 'full-access'}
          help={agent.permissions === 'full-access' ? 'Full access skips every permission prompt.' : undefined}
        >
          <Choice
            label={name + ' permissions'}
            value={agent.permissions}
            options={[
              { value: 'ask', label: 'Ask' },
              { value: 'full-access', label: 'Full access' }
            ]}
            onChange={(v) =>
              run(
                (async () => {
                  if (
                    v === 'full-access' &&
                    !(await ask({
                      title: 'Give ' + name + ' full access?',
                      message: 'This skips every permission prompt for this agent.',
                      submit: 'Enable full access',
                      danger: true
                    }))
                  )
                    return
                  save({ permissions: v === 'full-access' ? v : 'ask' })
                })()
              )
            }
          />
        </Row>
        <Row
          {...row('calledAs', 'When another agent opens it')}
          warning={bypasses(agent.calledAs)}
          help={
            bypasses(agent.calledAs)
              ? 'Skips permission prompts, even when the agent that opens it has them.'
              : 'The full command, such as ' + EXAMPLES[id] + '. Leave it empty to start it as above.'
          }
        >
          <TextField
            label={name + ' command when another agent opens it'}
            value={formatArguments(agent.calledAs)}
            placeholder="Same as above"
            limit={4096}
            save={(s) => save({ calledAs: splitArguments(s) })}
          />
        </Row>
      </ul>
    </li>
  )
}
export function Agents() {
  return (
    <>
      <Field section="agents" field="default" label="Default agent" options={[...AGENT_IDS, 'none']} />
      {AGENT_IDS.map((id) => (
        <Agent key={id} id={id} />
      ))}
    </>
  )
}
