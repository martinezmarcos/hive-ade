import { useEffect, useState } from 'react'
import {
  ACTION_IDS,
  KEYBINDINGS,
  bindingsFor,
  chordOf,
  findConflicts,
  formatChord,
  type ActionId
} from '@shared/contract'
import { data, settingsWrites, useData } from '../../state/data'
import { Tool } from '../Icons'
import { Field, Row, titleCase } from './Fields'
import { withChords } from './overrides'

export function Shortcuts() {
  const overrides = useData((s) => s.settings.shortcuts.overrides)
  const platform = useData((s) => s.system!.platform)
  const [recording, record] = useState<ActionId | null>(null)
  function save(action: ActionId, chords: readonly string[]) {
    void settingsWrites.update({
      shortcuts: { overrides: withChords(data().settings.shortcuts.overrides, action, chords, platform) }
    })
  }
  useEffect(() => {
    if (!recording) return
    function press(e: KeyboardEvent) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.key === 'Escape') return record(null)
      const chord = chordOf(e, platform)
      if (!chord || e.repeat) return
      save(recording!, [...bindingsFor(recording!, platform, data().settings.shortcuts.overrides), chord])
      record(null)
    }
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [recording, platform])
  const conflicts = findConflicts(platform, overrides)
  return (
    <>
      <Field
        section="shortcuts"
        field="terminalPriority"
        label="Terminal shortcut priority"
        options={['app', 'terminal']}
        help="Terminal priority leaves plain Ctrl shortcuts to the shell, except copy and paste."
      />
      {(['global', 'tabs', 'terminal', 'editor', 'explorer', 'browser'] as const).map((scope) => (
        <li className="setting-group" key={scope}>
          <h3>{titleCase(scope)}</h3>
          <ul className="connections">
            {ACTION_IDS.filter((id) => KEYBINDINGS[id].scope === scope).map((id) => {
              const chords = bindingsFor(id, platform, overrides)
              const title = KEYBINDINGS[id].title
              const warnings = conflicts
                .filter((c) => c.actions.includes(id))
                .map(
                  (c) =>
                    formatChord(c.chord, platform) +
                    ' is also assigned to ' +
                    c.actions
                      .filter((a) => a !== id)
                      .map((a) => KEYBINDINGS[a].title)
                      .join(', ')
                )
              return (
                <Row
                  key={id}
                  label={title}
                  help={warnings.join('. ')}
                  warning={warnings.length > 0}
                  keywords={[scope, id, ...chords, ...chords.map((c) => formatChord(c, platform))].join(' ')}
                  reset={Object.hasOwn(overrides, id) ? () => save(id, bindingsFor(id, platform)) : undefined}
                >
                  {chords.map((chord, i) => (
                    <button
                      className="chord"
                      key={i}
                      title={'Remove ' + formatChord(chord, platform)}
                      onClick={() =>
                        save(
                          id,
                          chords.filter((_, j) => i !== j)
                        )
                      }
                    >
                      <kbd>{formatChord(chord, platform)}</kbd>
                      <span aria-hidden="true">×</span>
                    </button>
                  ))}
                  {recording === id ? (
                    <button data-recording="true" onBlur={() => record(null)} onClick={() => record(null)} autoFocus>
                      Press a shortcut…
                    </button>
                  ) : (
                    <Tool icon="add" title={'Record shortcut for ' + title} onClick={() => record(id)} />
                  )}
                </Row>
              )
            })}
          </ul>
        </li>
      ))}
    </>
  )
}
