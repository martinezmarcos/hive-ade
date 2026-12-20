import { useReviewDelivery } from './review'
import { settingsQueue } from './settingsQueue'
import { create } from 'zustand'
import {
  DEFAULT_SETTINGS,
  type Settings,
  type Project,
  type AgentInfo,
  type TerminalInfo,
  type SystemInfo,
  type UiState
} from '@shared/contract'
import { hive } from '../api'

type Data = {
  ready: boolean
  error: string
  projects: Project[]
  terminals: TerminalInfo[]
  agents: AgentInfo[]
  settings: Settings
  system: SystemInfo | null
  ui: UiState | null
}
export const useData = create<Data>(() => ({
  ready: false,
  error: '',
  projects: [],
  terminals: [],
  agents: [],
  settings: DEFAULT_SETTINGS,
  system: null,
  ui: null
}))
export const data = useData.getState
export function report(error: unknown) {
  useData.setState({ error: error instanceof Error ? error.message : String(error) })
}
export function run(task: Promise<unknown>) {
  void task.catch(report)
}

export const settingsWrites = settingsQueue(hive.settings, (settings) => useData.setState({ settings }), report)

let uiWrite = Promise.resolve()
export function updateUi(patch: Partial<UiState>) {
  const ui = { ...data().ui!, ...patch }
  useData.setState({ ui })
  uiWrite = uiWrite
    .then(() => {
      if (data().ui === ui) return hive.ui.save(ui)
    })
    .catch(report)
}

export function flushUi() {
  return uiWrite
}

export function connect() {
  let live = true
  const seen = new Set<keyof Data>()
  const pending: ((terms: TerminalInfo[]) => TerminalInfo[])[] = []
  let listed = false
  function changed<K extends keyof Data>(key: K, value: Data[K]) {
    seen.add(key)
    useData.setState({ [key]: value })
  }
  function terminals(edit: (terms: TerminalInfo[]) => TerminalInfo[]) {
    if (!listed) pending.push(edit)
    else useData.setState((s) => ({ terminals: edit(s.terminals) }))
  }
  const off = [
    hive.on('projects.changed', (v) => changed('projects', v)),
    hive.on('agents.changed', (v) => changed('agents', v)),
    hive.on('settings.changed', (v) => {
      seen.add('settings')
      settingsWrites.receive(v)
    }),
    hive.on('terminal.changed', (t) => {
      const delivery = useReviewDelivery.getState()
      const review = delivery.byWorktree[t.worktreeId]
      if (review && !review.submitted && review.terminalId === t.id && t.agent?.state === 'working') delivery.clear(t.worktreeId)
      terminals(items => items.some(i => i.id === t.id) ? items.map(i => i.id === t.id ? t : i) : [...items, t])
    }),
    hive.on('terminal.closed', (e) => terminals((items) => items.filter((i) => i.id !== e.terminalId)))
  ]
  run(
    Promise.all([
      hive.projects.list(),
      hive.agents.list(),
      hive.settings.get(),
      hive.terminals.list(),
      hive.system.info(),
      hive.ui.get()
    ])
      .then(([projects, agents, settings, initial, system, ui]) => {
        if (!live) return
        listed = true
        if (!seen.has('settings')) settingsWrites.receive(settings)
        const current = data()
        useData.setState({
          ready: true,
          system,
          ui,
          terminals: pending.reduce((items, edit) => edit(items), initial),
          projects: seen.has('projects') ? current.projects : projects,
          agents: seen.has('agents') ? current.agents : agents
        })
      })
      .catch((error) => {
        if (live) report(error)
      })
  )
  return () => {
    live = false
    off.forEach((stop) => stop())
  }
}
