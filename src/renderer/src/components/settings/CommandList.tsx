import { useData, settingsWrites, run } from '../../state/data'
import { ask } from '../Dialogs'
import { Tool } from '../Icons'
import { Row, TextField } from './Fields'

export function CommandList({ field }: { field: 'openIn' | 'quickCommands' }) {
  const entries = useData((s) => s.settings.general[field])
  const quick = field === 'quickCommands'
  const label = quick ? 'Quick commands' : 'Open in'
  type Entry = (typeof entries)[number] & { id?: string }
  const save = (next: Entry[]) => void settingsWrites.update({ general: { [field]: next } })
  function validate(name: string, command: string, index: number) {
    if (!name.trim() || !command.trim()) throw new Error('Enter a name and a command.')
    if (!quick && entries.some((e, i) => i !== index && e.name === name)) throw new Error('Choose a unique name.')
  }
  async function add() {
    const values = await ask({
      title: quick ? 'Add quick command' : 'Add application',
      fields: [
        { name: 'name', label: 'Name' },
        { name: 'command', label: 'Command' }
      ],
      submit: 'Add'
    })
    if (!values) return
    const { name, command } = values
    validate(name!, command!, -1)
    save([...entries, { name: name!, command: command!, ...(quick ? { id: crypto.randomUUID() } : {}) }])
  }
  return (
    <Row
      label={label}
      keywords={entries.map((e) => e.name + ' ' + e.command).join(' ')}
      reset={entries.length ? () => save([]) : undefined}
    >
      <div className="command-list">
        {entries.map((entry: Entry, index) => {
          const move = (offset: number) => {
            const next = [...entries]
            next.splice(index + offset, 0, ...next.splice(index, 1))
            save(next)
          }
          return (
            <div className="command-entry" key={entry.id ?? index}>
              {(['name', 'command'] as const).map((key) => (
                <TextField
                  key={key}
                  label={label + ' ' + key}
                  value={entry[key]}
                  save={(value) => {
                    const next = { ...entry, [key]: value }
                    validate(next.name, next.command, index)
                    save(entries.map((e, i) => (i === index ? next : e)))
                  }}
                />
              ))}
              <span>
                {quick && (
                  <>
                    <Tool icon="up" title={'Move up ' + entry.name} disabled={!index} onClick={() => move(-1)} />
                    <Tool
                      icon="down"
                      title={'Move down ' + entry.name}
                      disabled={index === entries.length - 1}
                      onClick={() => move(1)}
                    />
                  </>
                )}
                <Tool
                  icon="trash"
                  title={'Delete ' + entry.name}
                  onClick={() => save(entries.filter((_, i) => i !== index))}
                />
              </span>
            </div>
          )
        })}
        <button onClick={() => run(add())}>{quick ? 'Add quick command' : 'Add application'}</button>
      </div>
    </Row>
  )
}
