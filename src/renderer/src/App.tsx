import { PullDialogs } from './components/PullRequests'
import { connectPulls } from './state/pulls'
import { lazy, Suspense, useEffect } from 'react'
import { matchKey } from '@shared/contract'
import { hive } from './api'
import { Projects } from './components/Projects'
import { Tabs } from './components/Tabs'
import { Workspace } from './components/Workspace'
import { Inspector } from './components/Inspector'
import { Accounts, UsageStatus } from './components/Accounts'
import { BrowserPages } from './components/BrowserPages'
import { Backdrop } from './components/Backdrop'
import { Divider } from './components/Divider'
import { ask, Dialogs } from './components/Dialogs'
import { GlassDialogs } from './components/GlassDialogs'
import { ContextMenu } from './components/Menu'
import { openPalette, Palette } from './components/Palette'
import { Wordmark } from './components/Wordmark'
import { Slide } from './components/Slide'
import { Tool, Icon } from './components/Icons'
import { action, hint } from './state/actions'
import { cancelPicks, connectBrowser } from './state/browser'
import { connect, data, flushUi, run, settingsWrites, updateUi, useData } from './state/data'
import { anyDirty, watchDocs } from './state/docs'
import { clean, flushLayouts } from './state/layout'
import { selected } from './state/projects'
import { connectAccounts } from './state/accounts'
import { connectHarnesses } from './state/harnesses'
import { connectBoard } from './state/board'
import { connectAutomations } from './state/automations'
import { connectInbox } from './state/inbox'
import { connectUpdates } from './state/updates'
import { cancelDictation, connectVoice } from './state/voice'
import { Greeting } from './components/Greeting'
import { DictationButton, DictationSetup } from './components/Dictation'
import { UpdateButton } from './components/Update'
import { showView, useView, view as currentView } from './state/view'
import { useAppearance } from './state/appearance'
import { connectWallpaper, showsWindows } from './state/wallpaper'
import { connectOpenBotReveal } from './state/openbot'

const Inbox = lazy(() => import('./components/Inbox').then(m => ({ default: m.Inbox })))

const Harnesses = lazy(() => import('./components/Harnesses').then(m => ({ default: m.Harnesses })))
const Board = lazy(() => import('./components/Board').then(m => ({ default: m.Board })))
const Automations = lazy(() => import('./components/Automations').then(m => ({ default: m.Automations })))

const Flow = lazy(() => import('./components/Flow').then(m => ({ default: m.Flow })))
const Stats = lazy(() => import('./components/Stats').then(m => ({ default: m.Stats })))

const SettingsView = lazy(() => import('./components/settings/Settings').then(m => ({ default: m.SettingsView })))

const focusOf = (target: EventTarget | null) => {
  const at = (selector: string) => (target as HTMLElement | null)?.closest?.(selector)
  return at('.xterm') ? 'terminal' : at('.cm-editor') ? 'editor' : at('.file-tree') ? 'explorer' : at('.browser-bar, .browser-hole, .browser-page') ? 'browser' : 'app'
}
/** Escape dismisses, like in a dialog, so it is not a shortcut to reassign. */
function leaveSettings(e: KeyboardEvent) {
  if (currentView() !== 'settings' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false
  // An open list closes first, and a search is cleared first. Closed lists stay in the page, hidden.
  if (document.querySelector('[role=listbox]:not([hidden])')) return false
  const field = document.activeElement
  if (field instanceof HTMLInputElement && field.type === 'search' && field.value) return false
  e.preventDefault()
  e.stopImmediatePropagation()
  // Fields save when they lose the focus, which removing them does not count as.
  if (field instanceof HTMLElement) field.blur()
  showView('work')
  return true
}
let leaving = false
/** Any way of closing the window passes here, also the ones the compositor offers. */
function guardUnsaved(e: BeforeUnloadEvent) {
  if (leaving || !anyDirty()) return
  e.preventDefault()
  run(
    ask({
      title: 'Close with unsaved files?',
      message: 'Your edits are lost if you close now.',
      submit: 'Close anyway',
      danger: true
    }).then(async (yes) => {
      if (!yes) return
      leaving = true
      await hive.system.window('close')
    })
  )
}

async function restart(go = () => hive.system.restart()) {
  if (anyDirty()) {
    const confirmed = await ask({
      title: 'Restart with unsaved files?',
      message: 'Restarting discards your unsaved edits.',
      submit: 'Discard and restart',
      danger: true
    })
    if (!confirmed) return
  }
  await Promise.all([settingsWrites.flush(), flushLayouts(), flushUi()])
  leaving = true
  try {
    await go()
  } finally {
    leaving = false
  }
}

async function update() {
  await hive.updates.download()
  await restart(() => hive.updates.install())
}

export function App() {
  const ready = useData(s => s.ready)
  const error = useData(s => s.error)
  const settings = useData(s => s.settings)
  const system = useData(s => s.system)
  const ui = useData(s => s.ui)
  const w = useData(selected)
  const sessions = useData(s => s.terminals.filter(t => t.worktreeId === w?.id).length)
  const { light, solid, style } = useAppearance(settings, system)
  const view = useView((s) => s.view)
  useEffect(connect, [])
  useEffect(() => connectWallpaper(hive), [])
  useEffect(connectInbox, [])
  useEffect(connectPulls, [])
  useEffect(connectAutomations, [])
  useEffect(connectBoard, [])
  useEffect(connectHarnesses, [])
  useEffect(connectUpdates, [])
  useEffect(connectVoice, [])
  useEffect(connectAccounts, [])
  useEffect(() => connectBrowser(({ action: key, digit }) => void action(key, digit)), [])
  useEffect(connectOpenBotReveal, [])
  useEffect(watchDocs, [])
  useEffect(() => {
    window.addEventListener('beforeunload', guardUnsaved)
    return () => window.removeEventListener('beforeunload', guardUnsaved)
  }, [])
  useEffect(() => useData.subscribe((current, previous) => {
    if (current.terminals === previous.terminals) return
    const remaining = new Set(current.terminals.map(t => t.id))
    for (const id of new Set(previous.terminals.filter(t => !remaining.has(t.id)).map(t => t.worktreeId))) clean(id)
  }), [])
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (document.querySelector('[data-recording="true"]')) return
      if (!data().ready || e.isComposing || document.querySelector('dialog[open], :popover-open:not([role=tooltip])')) return
      if (e.key === 'Escape' && leaveSettings(e)) return
      // Before the terminal, where Escape would stop the agent.
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && cancelDictation()) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      // With the page focused, the other side hears it.
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && cancelPicks()) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      const match = matchKey(e, {
        platform: data().system!.platform,
        focus: focusOf(e.target),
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
  useEffect(() => {
    if (ui && ui.activeWorktreeId !== (w?.id ?? null)) updateUi({ activeWorktreeId: w?.id ?? null })
  }, [ui, w?.id])
  if (!ready || !ui || !system)
    return (
      <div className="app empty" style={style}>
        <Wordmark height={40} />
        {error}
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
  // Files and Git belong to a worktree, so they leave with it.
  const inspecting = ui.rightSidebar.open && view === 'work'
  return (
    <>
    {system.paintsWallpaper && !solid && <Backdrop covered={showsWindows(settings, system) ? (system.keepsBlur ? 'always' : 'focused') : 'never'} />}
    <div
      className={'app ' + (light ? 'light' : 'dark')}
      data-reduced={settings.appearance.reduceEffects}
      style={{ ...style, zoom: ui.zoom }}
    >
      <header className={'titlebar ' + system.platform}>
        <div className="title-rail" style={{ width: ui.leftSidebar.open ? ui.leftSidebar.width : 'auto' }}>
          <div className="brand">
            <Wordmark />
          </div>
          <span className="rail" />
          <Tool
            icon="left"
            title={hint('sidebar.left')}
            aria-pressed={ui.leftSidebar.open}
            onClick={() => action('sidebar.left')}
          />
        </div>
        {w && view === 'work' && <Tabs worktree={w.id} />}
        <span className="spacer" />
        {view === 'work' && (
          <Tool
            icon="right"
            title={hint('sidebar.right')}
            aria-pressed={ui.rightSidebar.open}
            onClick={() => action('sidebar.right')}
          />
        )}
        <UpdateButton update={() => run(update())} />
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
                      ? Promise.all([settingsWrites.flush(), flushLayouts(), flushUi()]).then(() => hive.system.window(v))
                      : hive.system.window(v)
                  )
                }
              />
            ))}
          </div>
        )}
      </header>
      <div className="body">
        <Slide className="left-slot" open={ui.leftSidebar.open} width={ui.leftSidebar.width}>
          <Projects active={w?.id} />
        </Slide>
        <div className="side-divider" inert={!ui.leftSidebar.open}>
          {side(true)}
        </div>
        <div className="card">
          <Suspense fallback={<main className="view empty quiet" role="status">Loading…</main>}>
            {view === 'settings' ? <SettingsView restart={() => run(restart())} /> : view === 'inbox' ? <Inbox /> : view === 'board' ? <Board /> : view === 'harnesses' ? <Harnesses /> : view === 'automations' ? <Automations /> : view === 'accounts' ? <Accounts /> : view === 'flow' ? <Flow /> : view === 'stats' ? <Stats /> : <Workspace w={w} light={light} />}
          </Suspense>
        </div>
        <div className="side-divider" inert={!inspecting}>
          {side(false)}
        </div>
        <Slide className="right-slot" open={inspecting} width={ui.rightSidebar.width}>
          <Inspector view={ui.rightSidebar.view} w={w} />
        </Slide>
      </div>
      <BrowserPages />
      <footer className="status">
        <button
          disabled={!w?.branch}
          title={w?.branch ? 'Switch branch · ' + w.branch : undefined}
          onClick={() => openPalette('branches')}
        >
          <Icon name="branch" size={14} />
          <span>{w?.branch ?? w?.name ?? 'No worktree'}</span>
        </button>
        <span className="rail" />
        <span className="path" title={w?.path}>
          {w?.path.replace(system.home, '~')}
        </span>
        <span className="spacer" />
        <DictationButton />
        <UsageStatus />
        <Icon name="shell" size={14} />
        <span>
          {sessions} {sessions === 1 ? 'terminal' : 'terminals'}
        </span>
      </footer>
      {error && (
        <div className="error" role="alert">
          {error}
          <Tool icon="close" title="Dismiss error" onClick={() => useData.setState({ error: '' })} />
        </div>
      )}
      <Palette />
      <ContextMenu />
      <PullDialogs />
      <DictationSetup />
      <Greeting />
      <Dialogs />
      {!solid && <GlassDialogs />}
    </div>
    </>
  )
}
