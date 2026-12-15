import { useEffect } from 'react'
import { matchKey } from '@shared/contract'
import { hive } from './api'
import { Projects } from './components/Projects'
import { Tabs } from './components/Tabs'
import { Workspace } from './components/Workspace'
import { Inspector } from './components/Inspector'
import { Divider } from './components/Divider'
import { Dialogs } from './components/Dialogs'
import { Tool, Icon } from './components/Icons'
import { action, hint } from './state/actions'
import { connect, data, flushUi, run, updateUi, useData } from './state/data'
import { clean, flushLayouts, useLayouts } from './state/layout'
import { selected } from './state/projects'
import { useAppearance } from './state/appearance'

export function App() {
  const { ready, error, settings, system, ui, terminals } = useData()
  const { light, style } = useAppearance(settings, system?.transparentWindow ?? true)
  useEffect(connect, [])
  useEffect(() => {
    for (const id of Object.keys(useLayouts.getState().byId)) clean(id)
  }, [terminals])
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!data().ready || e.isComposing || document.querySelector('dialog[open], :popover-open')) return
      const terminal = (e.target as HTMLElement)?.closest('.xterm')
      const match = matchKey(e, {
        platform: data().system!.platform,
        focus: terminal ? 'terminal' : 'app',
        ...data().settings.shortcuts
      })
      if (match && action(match.action, match.digit)) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [])
  const w = selected()
  useEffect(() => {
    if (ui && ui.activeWorktreeId !== (w?.id ?? null)) updateUi({ activeWorktreeId: w?.id ?? null })
  }, [ui, w?.id])
  if (!ready || !ui || !system)
    return (
      <div className="app empty" style={style}>
        <Icon name="hive" />
        {error || 'Opening workspace…'}
        {error && <button onClick={() => location.reload()}>Retry</button>}
      </div>
    )
  const side = (left: boolean) => {
    const key = left ? 'leftSidebar' : 'rightSidebar',
      s = ui[key]
    return (
      <Divider
        label={'Resize ' + (left ? 'project list' : 'inspector')}
        min={152}
        max={480}
        value={s.width}
        measure={(e) => {
          const box = e.currentTarget.closest('.app')!.getBoundingClientRect()
          return (left ? e.clientX - box.left : box.right - e.clientX) / ui.zoom
        }}
        change={(width) => updateUi({ [key]: { ...s, width: Math.round(width) } })}
      />
    )
  }
  const sessions = terminals.filter((t) => t.worktreeId === w?.id)
  return (
    <div
      className={'app ' + (light ? 'light' : 'dark')}
      data-reduced={settings.appearance.reduceEffects}
      style={{ ...style, zoom: ui.zoom }}
    >
      <header className={'titlebar ' + system.platform}>
        <div className="title-rail" style={{ width: ui.leftSidebar.open ? ui.leftSidebar.width : undefined }}>
          <div className="brand">
            <Icon name="hive" size={23} />
            Hive
          </div>
          <span className="rail" />
          <Tool
            icon="left"
            title={hint('sidebar.left')}
            aria-pressed={ui.leftSidebar.open}
            onClick={() => action('sidebar.left')}
          />
        </div>
        {w && <Tabs worktree={w.id} />}
        <span className="spacer" />
        <Tool
          icon="right"
          title={hint('sidebar.right')}
          aria-pressed={ui.rightSidebar.open}
          onClick={() => action('sidebar.right')}
        />
        {system.platform !== 'darwin' && (
          <div className="window-buttons">
            {(['minimize', 'toggle-maximize', 'close'] as const).map((v, i) => (
              <Tool
                key={v}
                title={['Minimize window', 'Maximize or restore window', 'Close window'][i]!}
                icon={v === 'toggle-maximize' ? 'maximize' : v}
                onClick={() =>
                  run(
                    v === 'close'
                      ? Promise.all([flushLayouts(), flushUi()]).then(() => hive.system.window(v))
                      : hive.system.window(v)
                  )
                }
              />
            ))}
          </div>
        )}
      </header>
      <div className="body">
        {ui.leftSidebar.open && (
          <>
            <div className="left-slot" style={{ width: ui.leftSidebar.width }}>
              <Projects active={w?.id} />
            </div>
            {side(true)}
          </>
        )}
        <div className="card">
          <Workspace w={w} light={light} />
          {ui.rightSidebar.open && (
            <>
              {side(false)}
              <div className="right-slot" style={{ width: ui.rightSidebar.width }}>
                <Inspector view={ui.rightSidebar.view} />
              </div>
            </>
          )}
        </div>
      </div>
      <footer className="status">
        <Icon name="branch" size={13} />
        <span title={w?.branch ?? w?.name}>{w?.branch ?? w?.name ?? 'No worktree'}</span>
        <span className="rail" />
        <span className="path" title={w?.path}>
          {w?.path.replace(system.home, '~')}
        </span>
        <span className="spacer" />
        <Icon name="shell" size={13} />
        {sessions.length} {sessions.length === 1 ? 'terminal' : 'terminals'}
      </footer>
      {error && (
        <div className="error" role="alert">
          {error}
          <Tool icon="close" title="Dismiss error" onClick={() => useData.setState({ error: '' })} />
        </div>
      )}
      <Dialogs />
    </div>
  )
}
