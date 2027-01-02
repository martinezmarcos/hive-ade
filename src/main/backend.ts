import { Activity } from './services/activity/activity'
import { OpenBot, parseOpenBotRead } from './services/openbot/openbot'
import { Pulls, runGh } from './services/pulls'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { release, tmpdir } from 'node:os'
import { Worker } from 'node:worker_threads'
import { join, normalize } from 'node:path'
import { app, clipboard, dialog, nativeTheme, Notification, powerSaveBlocker, safeStorage, screen, session, shell, type BrowserWindow } from 'electron'
import { applySettingsPatch, BROWSER_PARTITION, DEFAULT_SETTINGS, HiveError, parseSettings, type HiveApi, type WindowPlacement } from '@shared/contract'
import { Accounts, parseAccounts } from './services/accounts/accounts'
import { AgentSignals } from './services/agent-signals'
import { Attention } from './services/attention'
import { Automations, parseAutomations } from './services/automations'
import { Board, parseBoard } from './services/board'
import { Browser } from './services/browser/browser'
import { AgentCalls } from './services/agent-calls'
import { Agents } from './services/agents'
import { listFonts, openIn } from './services/desktop'
import { createEvents } from './services/events'
import { claudeModels } from './services/claude-models'
import { openCodeModels } from './services/opencode-models'
import { Harnesses, parseHarnesses } from './services/harnesses'
import { Inbox, parseInbox } from './services/inbox/inbox'
import { Files } from './services/files'
import { createInstaller, reopen } from './services/installer'
import { loadKeepBlur } from './services/keep-blur'
import { Wallpaper } from './services/wallpaper'
import { Updates } from './services/updates'
import { Voice } from './services/voice/voice'
import { HostClient } from './services/host-client'
import { JsonFile } from './services/json-file'
import { parseReviews, Review } from './services/review'
import { Projects, worktreeId } from './services/projects'
import { readShellEnv } from './services/shell-env'
import { SourceControl } from './services/source-control'
import { checkUi, parseClosed, parseState, parseTalks } from './services/state'
import { Terminals } from './services/terminals'
import { Prices } from './services/stats/prices'
import { parseScan, parseStats, Stats } from './services/stats/stats'

const ACTIVE_REFRESH_MS = 3_000

export type Backend = { api: HiveApi; transparentWindow: boolean; paintsWallpaper: boolean; setMaterial: (window: BrowserWindow) => void; unfocused: (window: BrowserWindow) => void; moved: () => void; hostPages: (window: BrowserWindow) => void; refresh: () => void; shuttingDown: () => void; dispose: () => void }

/** Windows gives no path for a user whose folder is missing, and Electron throws. Hive has to open anyway. */
function appData(): string {
  try {
    return app.getPath('appData')
  } catch {
    return join(app.getPath('home'), 'AppData', 'Roaming')
  }
}

function placementOf(window: BrowserWindow): WindowPlacement {
  const { x, y } = window.getContentBounds()
  const { bounds } = screen.getDisplayMatching(window.getBounds())
  return { x: x - bounds.x, y: y - bounds.y, displayWidth: bounds.width, displayHeight: bounds.height }
}

export async function createBackend(window: () => BrowserWindow | null): Promise<Backend> {
  const dataDir = app.getPath('userData')
  const settings = new JsonFile(join(dataDir, 'settings.json'), parseSettings)
  const store = new JsonFile(join(dataDir, 'state.json'), parseState)
  const { emit, on } = createEvents()
  const env = readShellEnv()
  const current = () => settings.value
  // The window is created once with this, so a change applies on the next start.
  // Windows would draw the desktop behind it without any blur, and break resizing. Its own materials turn
  // into flat grey when the user has transparency effects off, so there the page paints the wallpaper.
  const paintsWallpaper = process.platform === 'win32'
  // The material came with Windows 11 22H2.
  const blursWindows = paintsWallpaper && Number(release().split('.')[2]) >= 22621
  const keepBlur = blursWindows ? await loadKeepBlur() : null
  let blurring = false
  const setMaterial = (target: BrowserWindow) => {
    const { material, glassShows, reduceEffects } = current().appearance
    const next = blursWindows && material === 'glass' && glassShows === 'windows' && !reduceEffects
      // Windows settles whether a window gets blur when it first asks. One that asks with transparency effects
      // off stays grey after they are turned on, whatever it does.
      && !nativeTheme.prefersReducedTransparency
    if (next === blurring) return
    blurring = next
    target.setBackgroundColor(next ? '#00000000' : '#141414')
    target.setBackgroundMaterial(next ? 'acrylic' : 'none')
    if (!target.isFocused()) unfocused(target)
  }
  const unfocused = (target: BrowserWindow) => { if (blurring) keepBlur?.(target) }
  const transparentWindow = current().appearance.material === 'glass' && !paintsWallpaper

  const host = new HostClient({
    dataDir,
    entry: join(import.meta.dirname, 'pty-host.js'),
    onEvent: (event) => terminals.onHostEvent(event),
    onLost: () => terminals.onHostLost()
  })
  const agents = new Agents({ env, settings: current, emit, account: (id, accountId) => accounts.forAgent(id, accountId) })
  const accountStore = new JsonFile(join(dataDir, 'accounts.json'), parseAccounts)
  const accounts: Accounts = new Accounts({
    store: accountStore, dir: join(dataDir, 'accounts'), env, settings: current, emit, locate: agents.locate,
    open: (url) => void shell.openExternal(url),
    inUse: (id) => terminals.usesAccount(id)
  })
  const signals = new AgentSignals(join(dataDir, 'signals'))
  const projects = new Projects({ store, env, settings: current, emit, closeTerminals: (ids) => (files.release(ids), review.forget(ids), terminals.closeFor(ids)),
    runSetup: async (worktreeId, command) => {
      const { id } = await terminals.api.create({ worktreeId, agentId: null, cols: 120, rows: 32, command: command.trim().split(/\r?\n/).join('\r') })
      await terminals.api.rename(id, 'Setup')
      return id
    }
  })
  const closedStore = new JsonFile(join(dataDir, 'closed.json'), parseClosed)
  const calls = new AgentCalls(dataDir, {
    emit, nameOf: agents.nameOf,
    agents: async () => (await agents.api.list()).filter((a) => a.binaryPath && current().agents[a.id].enabled).map((a) => a.id),
    accounts: () => accounts.accounts.list(),
    terminals: { list: () => terminals.api.list(), openCalled: (input) => terminals.openCalled(input), called: (worktreeId, name) => terminals.called(worktreeId, name), message: (id, worktreeId, text) => terminals.message(id, worktreeId, text) },
    bots: { find: (name, worktreeId) => harnesses.byName(name, projects.worktree(worktreeId).projectId), list: (worktreeId) => harnesses.callable(projects.worktree(worktreeId).projectId) }
  })
  const talks = new JsonFile(join(dataDir, 'bot-talks.json'), parseTalks)
  const harnessStore = new JsonFile(join(dataDir, 'harnesses.json'), parseHarnesses)
  const harnesses = new Harnesses({
    store: harnessStore, dir: join(dataDir, 'harness'), emit,
    hasProject: (id) => projects.list().some((p) => p.id === id),
    hasAccount: (agentId, id) => accounts.forAgent(agentId, id)?.id === id,
    activeAccount: (agentId) => accounts.forAgent(agentId, null)?.id ?? null,
    inUse: (id) => terminals.usesHarness(id),
    open: (id, worktreeId) => terminals.openHarness(id, worktreeId), removed: (id) => terminals.forgetTalk(id),
    models: async (agentId, accountId) => {
      if (agentId === 'codex') return []
      const { file, env } = await agents.locate(agentId)
      if (agentId === 'opencode') return openCodeModels(file, env)
      return claudeModels(file, { ...env, ...accounts.forAgent('claude', accountId ?? null)?.env })
    }
  })
  const terminals: Terminals = new Terminals({ store, closedStore, talks, screens: join(dataDir, 'screens'), bin: calls.bin, env, settings: current, emit, agents, accounts, host, signals, harnesses, worktree: (id) => projects.worktree(id) })

  const updates = new Updates({ emit, installer: await createInstaller(() => app.quit()), automatic: () => current().general.checkForUpdates })

  const voice = new Voice({
    dir: join(dataDir, 'voice'), emit, settings: current,
    startWorker: (files) => new Worker(join(import.meta.dirname, 'voice-worker.js'), { workerData: files })
  })

  const locate = (id: string) => projects.locate(id)
  const trash = (path: string) => shell.trashItem(path)
  // A burst of writes by an agent asks for one refresh, not one per file.
  let touched: NodeJS.Timeout | null = null
  const files = new Files({
    env, emit, locate, trash,
    openFolder: async (path) => {
      // It answers with the reason instead of rejecting.
      const failure = await shell.openPath(path)
      if (failure) throw new HiveError('internal', failure)
    },
    showInFolder: (path) => shell.showItemInFolder(path),
    touched: (id) => {
      if (touched) clearTimeout(touched)
      touched = setTimeout(() => void projects.refreshWorktree(id), 250)
    }
  })
  const sourceControl = new SourceControl({
    env, settings: current, emit, agents, locate, trash,
    worktreeIdAt: (path) => {
      const id = worktreeId(normalize(path))
      return projects.list().some((p) => p.worktrees.some((w) => w.id === id)) ? id : null
    },
    refresh: (id) => projects.refreshWorktree(id)
  })

  const reviewStore = new JsonFile(join(dataDir, 'review.json'), parseReviews)
  const review = new Review({ store: reviewStore, emit, git: sourceControl, locate, terminals: { create: terminals.api.create, message: (...args) => terminals.message(...args) } })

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
  accounts.start()
  try {
    calls.start()
  } catch (error) {
    console.error('[hive] agents cannot open others', error)
  }
  updates.start()

  // A terminal only takes text, so a pasted image becomes a file and its path. Agents open it from there.
  // The temporary folder is private to this user, and its path rarely has the spaces that userData has on macOS.
  let pastedDir: Promise<string> | null = null
  let pastedCount = 0
  const savePastedImage = async (png: Buffer): Promise<string> => {
    const name = `image-${++pastedCount}.png`
    pastedDir ??= mkdtemp(join(tmpdir(), 'hive-paste-'))
    const path = join(await pastedDir, name)
    await writeFile(path, png, { mode: 0o600 })
    return path
  }
  const browser = new Browser({
    session: () => session.fromPartition(BROWSER_PARTITION), emit, settings: current, platform: process.platform as 'linux' | 'darwin' | 'win32',
    saveImage: savePastedImage, terminals: { create: terminals.api.create, message: (...args) => terminals.message(...args) }
  })

  let blocker: number | null = null
  // Electron drops a notification nobody holds, and its click with it.
  const shown = new Set<Notification>()
  const notify = (options: { title: string; body: string; silent: boolean }, click: () => void) => {
    const notification = new Notification(options)
    shown.add(notification)
    notification.on('close', () => shown.delete(notification))
    notification.on('click', () => {
      shown.delete(notification)
      const target = window()
      if (target?.isMinimized()) target.restore()
      target?.show()
      target?.focus()
      click()
    })
    notification.show()
  }
  const attention = new Attention(
    {
      settings: current,
      focused: () => window()?.isFocused() ?? false,
      nameOf: agents.nameOf,
      placeOf: (id) => projects.list().flatMap((p) => p.worktrees).find((w) => w.id === id)?.name ?? null,
      show: ({ terminalId, worktreeId, title, body, silent }) => {
        if (!Notification.isSupported()) return
        notify({ title, body, silent }, () => emit('terminal.reveal', { terminalId, worktreeId }))
      },
      keepAwake: (on) => {
        if (on) blocker = powerSaveBlocker.start('prevent-app-suspension')
        else if (blocker !== null) powerSaveBlocker.stop(blocker)
      }
    },
    await terminals.api.list()
  )
  on('terminal.changed', (terminal) => attention.changed(terminal))
  on('terminal.closed', ({ terminalId }) => attention.closed(terminalId))

  const automationStore = new JsonFile(join(dataDir, 'automations.json'), parseAutomations)
  const automations = new Automations({
    store: automationStore, emit,
    project: (id) => projects.list().find((p) => p.id === id) ?? null,
    createWorktree: (input) => projects.worktreesApi.create(input),
    terminals: terminals.api,
    detail: (id) => inbox.api.detail(id)
  })
  const boardStore = new JsonFile(join(dataDir, 'board.json'), parseBoard)
  const board = new Board(
    {
      store: boardStore, emit, settings: current,
      project: (id) => projects.list().find((p) => p.id === id) ?? null,
      createWorktree: (input) => projects.worktreesApi.create(input),
      branches: async (id) => (await sourceControl.api.branches(id)).map((b) => b.name),
      touched: (ids, primaryId) => sourceControl.touched(ids, primaryId),
      terminals: terminals.api,
      detail: (id) => inbox.api.detail(id)
    },
    await terminals.api.list()
  )
  on('terminal.changed', (terminal) => board.terminalChanged(terminal))
  on('terminal.closed', ({ terminalId }) => board.terminalClosed(terminalId))
  on('pulls.changed', ({ pulls }) => board.pullsChanged(pulls))
  inbox.onNew = (items) => void automations.onInbox(items)
  inbox.start()
  automations.start()

  const activity = new Activity({
    home: app.getPath('home'), emit,
    terminals: () => terminals.running(),
    write: (id, data) => terminals.api.write(id, data)
  })

  const openbotRead = new JsonFile(join(dataDir, 'openbot-read.json'), parseOpenBotRead)
  const openbot = new OpenBot({
    read: openbotRead,
    folder: join(appData(), 'OpenBot'), home: app.getPath('home'), emit, settings: current,
    focused: () => window()?.isFocused() ?? false,
    show: ({ agentId, routineId, title, body, silent }) => {
      if (Notification.isSupported()) notify({ title, body, silent }, () => emit('openbot.reveal', { agentId, routineId }))
    },
    launch: () => shell.openExternal('openbot://').catch(() => {
      throw new HiveError('not-installed', 'This system does not know how to open OpenBot.')
    })
  })
  openbot.start()

  const wallpaper = new Wallpaper({
    home: app.getPath('home'), emit,
    ...(paintsWallpaper ? { themes: join(appData(), 'Microsoft', 'Windows', 'Themes') } : {})
  })
  if (transparentWindow || paintsWallpaper) void wallpaper.start()

  const pulls = new Pulls({ projects: () => projects.list(), gh: runGh(env), git: sourceControl, baseOf: async (id) => (await review.api.get(id)).base, emit })

  const stats = new Stats({
    store: new JsonFile(join(dataDir, 'stats.json'), parseStats),
    scan: new JsonFile(join(dataDir, 'stats-scan.json'), parseScan),
    prices: new Prices(join(dataDir, 'prices.json')),
    emit,
    projects: () => projects.list(),
    projectOf: (id) => projects.list().find((p) => p.worktrees.some((w) => w.id === id))?.id ?? null,
    conversations: () => terminals.conversations(),
    accountsDir: join(dataDir, 'accounts')
  })
  on('terminal.changed', (terminal) => stats.terminalChanged(terminal))
  on('terminal.closed', ({ terminalId }) => stats.terminalClosed(terminalId))
  stats.start()

  const timer = setInterval(() => {
    const active = store.value.ui.activeWorktreeId
    if (active && window()?.isFocused()) void projects.refreshWorktree(active)
  }, ACTIVE_REFRESH_MS)

  // Windows starts a PowerShell for it. What was found last goes out at once, and the next look has the new ones.
  let found: ReturnType<typeof listFonts> | null = null
  const fonts = async () => {
    const last = found
    const now = env.then(listFonts)
    if (!last) return (found = now)
    void now.then((list) => { if (list.length) found = Promise.resolve(list) })
    return last
  }

  const requireWindow = () => {
    const target = window()
    if (!target) throw new HiveError('internal', 'The window is closed.')
    return target
  }
  const saveSettings = (next: ReturnType<typeof current>) => {
    const commands = JSON.stringify(Object.values(current().agents))
    settings.set(next)
    const target = window()
    if (target) setMaterial(target)
    emit('settings.changed', next)
    attention.update()
    voice.update()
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
        transparentWindow,
        paintsWallpaper,
        blursWindows,
        keepsBlur: keepBlur !== null,
        embedsPages: true
      }),
      pickFolder: async () => {
        const result = await dialog.showOpenDialog(requireWindow(), { properties: ['openDirectory', 'createDirectory'] })
        return result.canceled ? null : (result.filePaths[0] ?? null)
      },
      wallpaper: () => wallpaper.read(),
      placement: async () => placementOf(requireWindow()),
      openExternal: async (url) => {
        const protocol = URL.canParse(url) ? new URL(url).protocol : ''
        if (protocol !== 'http:' && protocol !== 'https:') throw new HiveError('invalid', 'Only web links can be opened.')
        await shell.openExternal(url)
      },
      readClipboard: async () => {
        const text = await clipboard.readText()
        if (text) return text
        const item = (await clipboard.read()).find((i) => i.types.includes('image/png'))
        if (!item) return ''
        const png = (await item.getType('image/png')) as Blob
        return savePastedImage(Buffer.from(await png.arrayBuffer()))
      },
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
      },
      fonts,
      testNotification: async () => {
        if (!Notification.isSupported()) throw new HiveError('internal', 'This system does not show notifications.')
        notify({ title: 'Hive', body: 'Notifications work.', silent: !current().notifications.sound }, () => {})
      },
      restart: async () => {
        reopen()
        app.quit()
      }
    },
    ui: {
      get: async () => store.value.ui,
      save: async (ui) => store.set({ ...store.value, ui: checkUi(ui) })
    },
    projects: projects.projectsApi,
    worktrees: {
      ...projects.worktreesApi,
      openIn: async (id, name) => {
        const entry = current().general.openIn.find((o) => o.name === name)
        if (!entry) throw new HiveError('not-found', 'That app is no longer in settings.')
        await openIn(entry.command, projects.worktree(id).path, await env)
      }
    },
    terminals: {
      ...terminals.api,
      create: async (input) => {
        const terminal = await terminals.api.create(input)
        if (input.continueFrom) board.continued(input.continueFrom, terminal.id)
        return terminal
      }
    },
    pulls: pulls.api,
    activity: activity.api,
    openbot: openbot.api,
    agents: agents.api,
    accounts: accounts.accounts,
    usage: accounts.usage,
    stats: stats.api,
    files: files.api,
    git: sourceControl.api,
    review: review.api,
    browser: browser.api,
    inbox: inbox.api,
    automations: automations.api,
    board: board.api,
    harnesses: harnesses.api,
    voice: voice.api,
    updates: updates.api,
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
    paintsWallpaper,
    setMaterial,
    unfocused,
    moved: () => {
      const target = window()
      if (target && !target.isMinimized()) emit('window.moved', placementOf(target))
    },
    hostPages: (target) => browser.host(target),
    refresh: () => void projects.refresh(),
    shuttingDown: () => terminals.hold(),
    dispose: () => {
      clearInterval(timer)
      files.dispose()
      inbox.dispose()
      automations.dispose()
      activity.dispose()
      openbot.dispose()
      wallpaper.dispose()
      stats.dispose()
      accounts.dispose()
      calls.dispose()
      updates.dispose()
      voice.dispose()
      signals.dispose()
      terminals.dispose()
      closedStore.flush()
      talks.flush()
      accountStore.flush()
      automationStore.flush()
      boardStore.flush()
      harnessStore.flush()
      inboxStore.flush()
      openbotRead.flush()
      reviewStore.flush()
      host.disconnect()
      store.flush()
      settings.flush()
    }
  }
}
