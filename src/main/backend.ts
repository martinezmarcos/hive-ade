import { join } from 'node:path'
import { app, clipboard, dialog, safeStorage, shell, type BrowserWindow } from 'electron'
import { applySettingsPatch, DEFAULT_SETTINGS, HiveError, parseSettings, type HiveApi } from '@shared/contract'
import { METHODS } from '@shared/contract/ipc'
import { Automations, parseAutomations } from './services/automations'
import { Agents } from './services/agents'
import { createEvents } from './services/events'
import { Inbox, parseInbox } from './services/inbox/inbox'
import { Files } from './services/files'
import { HostClient } from './services/host-client'
import { JsonFile } from './services/json-file'
import { Projects, worktreeId } from './services/projects'
import { readShellEnv } from './services/shell-env'
import { SourceControl } from './services/source-control'
import { checkUi, parseState } from './services/state'
import { Terminals } from './services/terminals'

const ACTIVE_REFRESH_MS = 3_000

/** A namespace that later builds fill in (see docs/PLAN.md). Lists are empty and actions say so. */
function pending<N extends 'accounts' | 'usage'>(namespace: N): HiveApi[N] {
  const methods = Object.keys(METHODS[namespace]).map((method) => [
    method,
    async () => {
      if (method === 'list') return []
      throw new HiveError('internal', 'This is not available yet.')
    }
  ])
  return Object.fromEntries(methods) as HiveApi[N]
}

export type Backend = { api: HiveApi; transparentWindow: boolean; refresh: () => void; dispose: () => void }

export async function createBackend(window: () => BrowserWindow | null): Promise<Backend> {
  const dataDir = app.getPath('userData')
  const settings = new JsonFile(join(dataDir, 'settings.json'), parseSettings)
  const store = new JsonFile(join(dataDir, 'state.json'), parseState)
  const { emit, on } = createEvents()
  const env = readShellEnv()
  const current = () => settings.value
  // The window is created once with this, so a change applies on the next start.
  const transparentWindow = current().appearance.material === 'glass'

  const host = new HostClient({
    dataDir,
    entry: join(import.meta.dirname, 'pty-host.js'),
    onEvent: (event) => terminals.onHostEvent(event),
    onLost: () => terminals.onHostLost()
  })
  const agents = new Agents({ env, settings: current, emit })
  const projects = new Projects({ store, env, settings: current, emit, closeTerminals: (ids) => terminals.closeFor(ids) })
  const terminals: Terminals = new Terminals({ store, env, settings: current, emit, agents, host, worktree: (id) => projects.worktree(id) })

  const locate = (id: string) => projects.locate(id)
  const trash = (path: string) => shell.trashItem(path)
  // A burst of writes by an agent asks for one refresh, not one per file.
  let touched: NodeJS.Timeout | null = null
  const files = new Files({
    env, emit, locate, trash,
    touched: (id) => {
      if (touched) clearTimeout(touched)
      touched = setTimeout(() => void projects.refreshWorktree(id), 250)
    }
  })
  const sourceControl = new SourceControl({
    env, settings: current, emit, agents, locate, trash,
    worktreeIdAt: (path) => {
      const id = worktreeId(path)
      return projects.list().some((p) => p.worktrees.some((w) => w.id === id)) ? id : null
    },
    refresh: (id) => projects.refreshWorktree(id)
  })

  // `basic_text` is Chromium's fixed password. That is no protection, so it counts as no keyring.
  const keyring =
    safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  const inboxStore = new JsonFile(join(dataDir, 'inbox.json'), parseInbox)
  const inbox = new Inbox({
    store: inboxStore, env, emit,
    vault: keyring
      ? { seal: (text) => safeStorage.encryptString(text).toString('base64'), open: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')) }
      : null
  })

  await terminals.restore().catch((error: unknown) => console.error('[hive] could not restore terminals', error))
  void projects.refresh()

  const automationStore = new JsonFile(join(dataDir, 'automations.json'), parseAutomations)
  const automations = new Automations({
    store: automationStore, emit,
    project: (id) => projects.list().find((p) => p.id === id) ?? null,
    createWorktree: (input) => projects.worktreesApi.create(input),
    terminals: terminals.api,
    detail: (id) => inbox.api.detail(id)
  })
  inbox.onNew = (items) => void automations.onInbox(items)
  inbox.start()
  automations.start()

  const timer = setInterval(() => {
    const active = store.value.ui.activeWorktreeId
    if (active && window()?.isFocused()) void projects.refreshWorktree(active)
  }, ACTIVE_REFRESH_MS)

  const requireWindow = () => {
    const target = window()
    if (!target) throw new HiveError('internal', 'The window is closed.')
    return target
  }
  const saveSettings = (next: ReturnType<typeof current>) => {
    const commands = JSON.stringify(Object.values(current().agents))
    settings.set(next)
    emit('settings.changed', next)
    if (JSON.stringify(Object.values(next.agents)) !== commands) void agents.api.refresh()
    return next
  }

  const api: HiveApi = {
    on,
    system: {
      info: async () => ({
        platform: process.platform as 'linux' | 'darwin' | 'win32',
        appVersion: app.getVersion(),
        home: app.getPath('home'),
        transparentWindow
      }),
      pickFolder: async () => {
        const result = await dialog.showOpenDialog(requireWindow(), { properties: ['openDirectory', 'createDirectory'] })
        return result.canceled ? null : (result.filePaths[0] ?? null)
      },
      openExternal: async (url) => {
        const protocol = URL.canParse(url) ? new URL(url).protocol : ''
        if (protocol !== 'http:' && protocol !== 'https:') throw new HiveError('invalid', 'Only web links can be opened.')
        await shell.openExternal(url)
      },
      readClipboard: async () => clipboard.readText(),
      writeClipboard: async (text) => {
        if (typeof text !== 'string') throw new HiveError('invalid', 'Only text can be copied.')
        clipboard.writeText(text)
      },
      window: async (action) => {
        const target = requireWindow()
        if (action === 'close') target.close()
        else if (action === 'minimize') target.minimize()
        else if (target.isMaximized()) target.unmaximize()
        else target.maximize()
      }
    },
    ui: {
      get: async () => store.value.ui,
      save: async (ui) => store.set({ ...store.value, ui: checkUi(ui) })
    },
    projects: projects.projectsApi,
    worktrees: projects.worktreesApi,
    terminals: terminals.api,
    agents: agents.api,
    accounts: pending('accounts'),
    usage: pending('usage'),
    files: files.api,
    git: sourceControl.api,
    inbox: inbox.api,
    automations: automations.api,
    settings: {
      get: async () => current(),
      update: async (patch) => saveSettings(applySettingsPatch(current(), patch)),
      reset: async (section) => {
        if (!Object.hasOwn(DEFAULT_SETTINGS, section)) throw new HiveError('invalid', 'Unknown settings section.')
        return saveSettings({ ...current(), [section]: DEFAULT_SETTINGS[section] })
      }
    }
  }
  return {
    api,
    transparentWindow,
    refresh: () => void projects.refresh(),
    dispose: () => {
      clearInterval(timer)
      files.dispose()
      inbox.dispose()
      automations.dispose()
      automationStore.flush()
      inboxStore.flush()
      host.disconnect()
      store.flush()
      settings.flush()
    }
  }
}
