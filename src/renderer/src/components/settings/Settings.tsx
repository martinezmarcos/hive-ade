import { useEffect, useState } from 'react'
import { DEFAULT_SETTINGS, type FontFamily, type Settings } from '@shared/contract'
import { hive } from '../../api'
import { run, settingsWrites } from '../../state/data'
import { ask } from '../Dialogs'
import { Icon } from '../Icons'
import { ScrollArea } from '../ScrollArea'
import { GlassIntro } from './GlassIntro'
import { Appearance } from './Appearance'
import { Terminal } from './Terminal'
import { Voice } from './Voice'
import { Agents } from './Agents'
import { Accounts } from './Accounts'
import { Git } from './Git'
import { Shortcuts } from './Shortcuts'
import { Notifications } from './Notifications'
import { General } from './General'
import { Fonts, Search, titleCase } from './Fields'

const sections = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]
let remembered: keyof Settings = 'appearance'
export function SettingsView({ restart }: { restart: () => void }) {
  const [section, setSection] = useState(remembered)
  const [text, setText] = useState('')
  const [fonts, setFonts] = useState<FontFamily[]>([])
  useEffect(() => {
    run(hive.system.fonts().then(setFonts))
  }, [])
  const query = text.trim().toLowerCase()
  const views = {
    appearance: <Appearance restart={restart} />,
    terminal: <Terminal />,
    voice: <Voice />,
    agents: <Agents />,
    accounts: <Accounts />,
    git: <Git />,
    shortcuts: <Shortcuts />,
    notifications: <Notifications />,
    general: <General />
  }
  return (
    <main className="view settings" aria-label="Settings">
      <header className="view-head">
        <h1>Settings</h1>
        <span className="spacer" />
        <label className="settings-search">
          <Icon name="search" size={14} />
          <input
            type="search"
            aria-label="Search settings"
            placeholder="Search settings"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      </header>
      <div className="view-body">
        <ScrollArea className="settings-nav">
          <nav aria-label="Settings sections">
            {sections.map((s) => (
              <button
                key={s}
                aria-current={!query && section === s}
                onClick={() => {
                  remembered = s
                  setSection(s)
                  setText('')
                }}
              >
                {titleCase(s)}
              </button>
            ))}
          </nav>
        </ScrollArea>
        <ScrollArea className="view-scroll" key={query ? 'search' : section}>
          <div className="view-column settings-column">
            {!query && <GlassIntro />}
            {(query ? sections : [section]).map((s) => (
              <section className="provider settings-section" key={s}>
                <h2 className="view-section">
                  {titleCase(s)}
                  <span className="spacer" />
                  <button
                    onClick={() =>
                      run(
                        (async () => {
                          if (
                            await ask({
                              title: 'Reset ' + titleCase(s) + ' settings?',
                              message: 'Restore the defaults for this section.',
                              submit: 'Reset section'
                            })
                          )
                            await settingsWrites.reset(s)
                        })()
                      )
                    }
                  >
                    Reset section
                  </button>
                </h2>
                <Search.Provider value={s.includes(query) ? '' : query}>
                  <Fonts.Provider
                    value={
                      s === 'terminal' ? [...fonts].sort((a, b) => Number(b.monospace) - Number(a.monospace)) : fonts
                    }
                  >
                    <ul className="connections settings-list">{views[s]}</ul>
                  </Fonts.Provider>
                </Search.Provider>
              </section>
            ))}
            {query && <p className="settings-empty view-note">No matching settings.</p>}
          </div>
        </ScrollArea>
      </div>
    </main>
  )
}
