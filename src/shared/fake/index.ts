import { grouped, inFolder } from '../folders'
import {
  applySettingsPatch, cardOverlaps, cardPull, columnAfter, DEFAULT_SETTINGS, firstIn, HARNESS_PRESETS, HiveError, moveCard, nextRunAt,
  type AgentId, type AgentState, type AutomationRun, type AutomationsState, type BoardColumn, type BrowserPick, type Card, type GitChange, type Harness, type HiveApi, type HiveEventName, type HiveEvents, type InboxState, type Project, type PullRequest, type PullsState,
  type ReviewDraft, type TerminalInfo, type UiState, type UpdateState, type VoiceState, type Worktree, type WorktreeLayout
} from '../contract'
import {
  fakeAccounts, fakeAgents, fakeBoard, fakeBranches, fakeFiles, fakeGitStatus, fakeImages, fakeInbox, fakeLog, fakeProjects, fakeStats, fakeTouched, fakeUsage
} from './data'
import { fakePick } from './browser'
import { fakeActivity } from './activity'
import { fakeOpenBot } from './openbot'

type FakeTerminal = { info: TerminalInfo; buffer: string; seq: number; line: string; attached: boolean }

const PROMPT = '\x1b[36m~\x1b[0m \x1b[32m❯\x1b[0m '
const AGENT_SCRIPT = [
  '\x1b[1mReading\x1b[0m src/checkout/total.ts\r\n',
  '\x1b[2mThe tax rate is applied before rounding each line.\x1b[0m\r\n',
  '\x1b[1mEdited\x1b[0m src/checkout/total.ts \x1b[32m+4\x1b[0m \x1b[31m-2\x1b[0m\r\n',
  '\x1b[32m✓\x1b[0m 11 tests passed\r\n'
]

/**
 * An in-memory HiveApi with believable data. Mutations behave like the real backend and emit the
 * same events, but touch no disk, process or network. `delayMs` simulates latency.
 */
export function createFakeApi({ delayMs = 40, now = Date.now }: { delayMs?: number; now?: () => number } = {}): HiveApi {
  const listeners = new Map<HiveEventName, Set<(payload: never) => void>>()
  let projects = fakeProjects()
  let agents = fakeAgents()
  let accounts = fakeAccounts()
  let usage = fakeUsage(now())
  let stats = fakeStats(now())
  let settings = DEFAULT_SETTINGS
  let branches = fakeBranches(now())
  const log = fakeLog(now())
  let inbox: InboxState = fakeInbox(now())
  const status = fakeGitStatus()
  const files = fakeFiles()
  const folders = new Set<string>()
  const versions = new Map<string, number>()
  const terminals = new Map<string, FakeTerminal>()
  const closed = new Map<string, FakeTerminal>()
  const layouts = new Map<string, WorktreeLayout>()
  const signIns = new Map<string, ReturnType<typeof setTimeout>[]>()
  let nextId = 1
  let ui: UiState = {
    activeWorktreeId: 'w-shop-main',
    leftSidebar: { open: true, width: 260 },
    rightSidebar: { open: true, width: 300, view: 'git' },
    zoom: 1,
    // Nothing is kept here, so it would greet on every reload.
    greeting: '2027-bee'
  }

  const emit = <E extends HiveEventName>(event: E, payload: HiveEvents[E]) => {
    for (const listener of listeners.get(event) ?? []) (listener as (p: HiveEvents[E]) => void)(structuredClone(payload))
    if (event === 'terminal.changed') followTerminal(payload as TerminalInfo)
    if (event === 'pulls.changed') followPulls()
  }
  const comments = new Map<string, string[]>()
  let automations: AutomationsState = { automations: [], runs: [] }
  const setAutomations = (patch: Partial<AutomationsState>) => {
    automations = { ...automations, ...patch }
    emit('automations.changed', automations)
  }
  let board: Card[] = fakeBoard(now())
  const states = new Map<string, AgentState>()
  const setBoard = (next: Card[]) => {
    board = next
    emit('board.changed', board)
  }
  const placeCard = (id: string, to: BoardColumn, beforeId: string | null, patch: Partial<Card> = {}) =>
    setBoard(moveCard(board, id, to, beforeId).map((c) => (c.id === id ? { ...c, ...patch, movedAt: board.find((o) => o.id === id)!.column === to ? c.movedAt : now() } : c)))
  const followTerminal = ({ id, agent }: TerminalInfo) => {
    if (!agent || states.get(id) === agent.state) return
    states.set(id, agent.state)
    for (const card of board.filter((c) => c.terminalId === id)) {
      const to = columnAfter(card.column, agent.state)
      if (to) placeCard(card.id, to, firstIn(board, to))
    }
  }
  const followPulls = () => {
    for (const card of board) {
      const pull = cardPull(card, projects.flatMap((p) => p.worktrees).find((w) => w.id === card.worktreeId)?.branch ?? card.branch, pulls.pulls)
      if (pull?.state === 'merged' && pull.number !== card.mergedPull) placeCard(card.id, 'done', firstIn(board, 'done'), { mergedPull: pull.number })
    }
  }
  let harnesses: Harness[] = [{ ...HARNESS_PRESETS.find((p) => p.id === 'qa-analyst')!.input, id: 'h-1', projectId: 'p-shop', checks: 'npm test' }, { ...HARNESS_PRESETS.find((p) => p.id === 'ship-change')!.input, id: 'h-2' }, { ...HARNESS_PRESETS.find((p) => p.id === 'code-reviewer')!.input, id: 'h-3' }, { ...HARNESS_PRESETS.find((p) => p.id === 'bug-fixer')!.input, id: 'h-4' }, { ...HARNESS_PRESETS.find((p) => p.id === 'code-reviewer')!.input, id: 'h-5', name: 'Second Opinion', agentId: 'codex', connectors: true, face: { piece: 'bishop', color: '#36ab98' } }, { ...HARNESS_PRESETS.find((p) => p.id === 'bug-fixer')!.input, id: 'h-6', name: 'Night Shift', agentId: 'opencode', model: 'deepseek/deepseek-chat', connectors: true, checks: '', face: { piece: 'knight', color: '#e0a03c' } }]
  const setHarnesses = (next: Harness[]) => {
    harnesses = next
    emit('harnesses.changed', harnesses)
  }
  const pull = (projectId: string, number: number, title: string, branch: string, rest: Partial<PullRequest>): PullRequest =>
    ({ projectId, number, title, branch, url: `https://github.com/acme/app/pull/${number}`, state: 'open', review: null, checks: null, updatedAt: now() - number * 60_000, ...rest })
  const pulls: PullsState = {
    error: null, updatedAt: now(),
    pulls: [
      pull(projects[0]!.id, 42, 'Show tax on its own line', 'feat/tax-line', { review: 'approved', checks: 'passing' }),
      pull(projects[0]!.id, 41, 'Checkout summary', 'feature/checkout-flow', { review: 'required', checks: 'running' }),
      ...(projects[1] ? [pull(projects[1].id, 17, 'Retry failed webhooks', 'fix/webhooks', { state: 'draft', checks: 'failing' })] : [])
    ]
  }
  let update: UpdateState = { phase: 'none', version: null, percent: null, supported: true }
  const setUpdate = (patch: Partial<UpdateState>) => {
    update = { ...update, ...patch }
    emit('updates.changed', update)
  }
  let voice: VoiceState = { phase: 'missing', percent: null, bytes: 36_000_000 }
  let heard = 0
  const setVoice = (next: VoiceState) => {
    voice = next
    emit('voice.changed', voice)
  }
  const setInbox = (patch: Partial<InboxState>) => {
    inbox = { ...inbox, ...patch }
    emit('inbox.changed', inbox)
  }
  /** Wraps a body with latency and clones the result, as IPC would. */
  const reply = async <T>(body: () => T): Promise<T> => {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    return structuredClone(body())
  }
  const missing = (what: string): never => {
    throw new HiveError('not-found', `${what} was not found.`)
  }
  const findWorktree = (id: string): Worktree =>
    projects.flatMap((p) => p.worktrees).find((w) => w.id === id) ?? missing('Worktree')
  const findProject = (id: string): Project => projects.find((p) => p.id === id) ?? missing('Project')
  const findTerminal = (id: string): FakeTerminal => terminals.get(id) ?? missing('Terminal')

  const output = (terminal: FakeTerminal, data: string) => {
    if (!terminals.has(terminal.info.id)) return
    terminal.seq += 1
    terminal.buffer = (terminal.buffer + data).slice(-100_000)
    if (terminal.attached) emit('terminal.data', { terminalId: terminal.info.id, data, seq: terminal.seq })
  }
  const setAgentState = (terminal: FakeTerminal, state: AgentState) => {
    if (!terminal.info.agent || !terminals.has(terminal.info.id)) return
    terminal.info.agent = { ...terminal.info.agent, state, since: now() }
    emit('terminal.changed', terminal.info)
  }
  const runAgent = (terminal: FakeTerminal) => {
    terminal.info.checks = undefined
    setAgentState(terminal, 'working')
    const checks = harnesses.find((h) => h.id === terminal.info.harness?.id)?.checks
    if (checks) setTimeout(() => {
      terminal.info.checks = 'running'
      setAgentState(terminal, 'working')
    }, 400 * (AGENT_SCRIPT.length - 1))
    AGENT_SCRIPT.forEach((line, i) => setTimeout(() => output(terminal, line), 400 * (i + 1)))
    setTimeout(() => {
      if (checks) terminal.info.checks = 'passed'
      setAgentState(terminal, 'done')
      output(terminal, '\r\n> ')
    }, 400 * (AGENT_SCRIPT.length + 1))
  }
  const addTerminal = (worktreeId: string, agentId: AgentId | null, title: string, state: AgentState = 'starting'): FakeTerminal => {
    const id = `t-${nextId++}`
    const account = accounts.find((a) => a.provider === agentId && a.active)
    const terminal: FakeTerminal = {
      info: {
        id, worktreeId, title, cwd: findWorktree(worktreeId).path, cols: 80, rows: 24, exitCode: null,
        agent: agentId && { id: agentId, state, accountId: account?.id ?? null, since: now() },
        shellAgent: null, shellAccountId: null
      },
      buffer: agentId ? `\x1b[1m${title}\x1b[0m\r\n\r\n> ` : PROMPT,
      seq: 1, line: '', attached: false
    }
    terminals.set(id, terminal)
    return terminal
  }
  const changed = (worktreeId: string) => {
    const entry = projects.flatMap((p) => p.worktrees).find((w) => w.id === worktreeId)
    if (entry) {
      const all = [...status.staged, ...status.unstaged]
      entry.changes = {
        files: new Set(all.map((c) => c.path)).size,
        additions: all.reduce((n, c) => n + c.additions, 0),
        deletions: all.reduce((n, c) => n + c.deletions, 0)
      }
    }
    emit('git.changed', { worktreeId })
    emit('projects.changed', projects)
  }
  const move = (from: GitChange[], to: GitChange[], paths: string[]) => {
    for (const path of paths) {
      const index = from.findIndex((c) => c.path === path)
      if (index >= 0) to.push(...from.splice(index, 1))
    }
  }
  const picks = new Map<number, () => void>()
  const reviews = new Map<string, ReviewDraft>()
  const reviewOf = (id: string): ReviewDraft => reviews.get(id) ?? { base: null, comments: [] }
  const setReview = (id: string, patch: Partial<ReviewDraft>) => {
    const draft = { ...reviewOf(id), ...patch }
    reviews.set(id, draft)
    emit('review.changed', { worktreeId: id, draft })
  }
  const version = (path: string) => String(versions.get(path) ?? 0)

  // One worktree starts with work in progress, one with an agent waiting, the rest empty.
  const seeded = [
    addTerminal('w-shop-main', 'claude', 'Round totals after tax', 'working'),
    addTerminal('w-shop-main', null, 'zsh'),
    addTerminal('w-shop-main', 'codex', 'Review checkout tests', 'done'),
    addTerminal('w-shop-checkout', 'codex', 'Build the checkout summary', 'needs-input')
  ]
  const leaf = (n: number) => ({ type: 'leaf' as const, id: `pane-${n}`, content: { kind: 'terminal' as const, terminalId: seeded[n]!.info.id } })
  layouts.set('w-shop-main', {
    activeTabId: 'tab-1',
    tabs: [
      { id: 'tab-1', customTitle: null, pinned: false, activePaneId: 'pane-0', root: { type: 'split', id: 'split-1', direction: 'row', ratio: 0.6, children: [leaf(0), leaf(1)] } },
      { id: 'tab-2', customTitle: null, pinned: false, activePaneId: 'pane-2', root: leaf(2) }
    ]
  })
  layouts.set('w-shop-checkout', { activeTabId: 'tab-3', tabs: [{ id: 'tab-3', customTitle: null, pinned: false, activePaneId: 'pane-3', root: leaf(3) }] })

  return {
    system: {
      info: () => reply(() => ({ platform: 'linux' as const, appVersion: '0.0.0-fake', home: '/home/dev', transparentWindow: true, paintsWallpaper: false, blursWindows: false, keepsBlur: false, embedsPages: false })),
      pickFolder: () => reply(() => `/home/dev/code/picked-${nextId++}`),
      openExternal: () => reply(() => undefined),
      readClipboard: () => reply(() => 'echo pasted'),
      writeClipboard: () => reply(() => undefined),
      window: () => reply(() => undefined),
      fonts: () => reply(() => [
        { name: 'Cantarell', monospace: false }, { name: 'Fira Code', monospace: true }, { name: 'JetBrainsMono NF', monospace: true },
        { name: 'Noto Sans', monospace: false }, { name: 'SF Pro Text', monospace: false }
      ]),
      wallpaper: () => reply(() => null),
      placement: () => reply(() => ({ x: 0, y: 0, displayWidth: 1920, displayHeight: 1080 })),
      testNotification: () => reply(() => undefined),
      restart: () => reply(() => undefined)
    },
    ui: {
      get: () => reply(() => ui),
      save: (state) => reply(() => void (ui = structuredClone(state)))
    },
    projects: {
      list: () => reply(() => projects),
      add: (path) =>
        reply(() => {
          const existing = projects.find((p) => p.path === path)
          if (existing) return existing
          const id = `p-${nextId++}`
          const name = path.split('/').filter(Boolean).at(-1) ?? path
          const project: Project = {
            id, name, path, isGitRepo: true, color: null, collapsed: false,
            worktrees: [{ id: `w-${nextId++}`, projectId: id, name, path, branch: 'main', isPrimary: true, changes: { files: 0, additions: 0, deletions: 0 } }]
          }
          projects.push(project)
          emit('projects.changed', projects)
          return project
        }),
      remove: (id) =>
        reply(() => {
          const ids = new Set(findProject(id).worktrees.map((w) => w.id))
          for (const t of [...terminals.values()]) {
            if (!ids.has(t.info.worktreeId)) continue
            terminals.delete(t.info.id)
            emit('terminal.closed', { terminalId: t.info.id })
          }
          projects = projects.filter((p) => p.id !== id)
          emit('projects.changed', projects)
        }),
      update: (id, patch) =>
        reply(() => {
          if (patch.folder !== undefined) projects = inFolder(projects, id, patch.folder)
          const project = Object.assign(findProject(id), patch)
          emit('projects.changed', projects)
          return project
        }),
      reorder: (ids) =>
        reply(() => {
          projects = grouped(projects.toSorted((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)))
          emit('projects.changed', projects)
        })
    },
    worktrees: {
      create: ({ projectId, name, branch }) =>
        reply(() => {
          const project = findProject(projectId)
          if (!name.trim() || !branch.trim()) throw new HiveError('invalid', 'A worktree needs a name and a branch.')
          if (project.worktrees.some((w) => w.branch === branch)) throw new HiveError('conflict', `${branch} is already checked out.`)
          const created: Worktree = {
            id: `w-${nextId++}`, projectId, name, path: `/home/dev/code/.hive-worktrees/${name}`, branch, isPrimary: false,
            changes: { files: 0, additions: 0, deletions: 0 }
          }
          project.worktrees.push(created)
          emit('projects.changed', projects)
          return created
        }),
      rename: (id, name) =>
        reply(() => {
          const target = findWorktree(id)
          target.name = name.trim() || (target.path.split('/').at(-1) ?? target.name)
          emit('projects.changed', projects)
        }),
      remove: (id, { force }) =>
        reply(() => {
          const target = findWorktree(id)
          if (target.isPrimary) throw new HiveError('invalid', 'The main checkout cannot be removed.')
          if (target.changes?.files && !force) throw new HiveError('dirty', `${target.name} has uncommitted changes.`)
          for (const t of [...terminals.values()]) {
            if (t.info.worktreeId !== id) continue
            terminals.delete(t.info.id)
            emit('terminal.closed', { terminalId: t.info.id })
          }
          const project = findProject(target.projectId)
          project.worktrees = project.worktrees.filter((w) => w.id !== id)
          emit('projects.changed', projects)
        }),
      openIn: (_id, name) =>
        reply(() => {
          if (!settings.general.openIn.some((o) => o.name === name)) throw new HiveError('not-found', 'That app is no longer in settings.')
        }),
      getLayout: (id) => reply(() => layouts.get(id) ?? { tabs: [], activeTabId: null }),
      saveLayout: (id, layout) => reply(() => void layouts.set(id, structuredClone(layout)))
    },
    terminals: {
      list: () => reply(() => [...terminals.values()].map((t) => t.info)),
      create: ({ worktreeId, cols, rows, agentId, accountId, command, harnessId }) =>
        reply(() => {
          const harness = harnessId ? (harnesses.find((h) => h.id === harnessId) ?? missing('Bot')) : null
          const agent = agents.find((a) => a.id === agentId)
          if (agent && !agent.binaryPath) throw new HiveError('not-installed', `${agent.name} is not installed.`)
          const terminal = addTerminal(worktreeId, agentId, harness?.name ?? agent?.name ?? 'zsh')
          Object.assign(terminal.info, { cols, rows, ...(harness ? { harness: { id: harness.id, name: harness.name } } : {}) })
          const login = accountId ?? harness?.accountId
          if (login && terminal.info.agent) terminal.info.agent = { ...terminal.info.agent, accountId: login }
          if (agentId) setTimeout(() => setAgentState(terminal, 'idle'), 300)
          else if (command) output(terminal, `${command}\r\n${PROMPT}`)
          emit('terminal.changed', terminal.info)
          return terminal.info
        }),
      attach: (id) =>
        reply(() => {
          const terminal = findTerminal(id)
          terminal.attached = true
          return { info: terminal.info, data: terminal.buffer, seq: terminal.seq }
        }),
      detach: (id) => reply(() => void (findTerminal(id).attached = false)),
      // No latency: typing must echo at once.
      useAccount: () => reply(() => undefined),
      write: async (id, data) => {
        const terminal = findTerminal(id)
        if (terminal.info.exitCode !== null) return
        for (const char of data) {
          if (char === '\r') {
            const line = terminal.line.trim()
            terminal.line = ''
            output(terminal, '\r\n')
            if (terminal.info.agent) {
              if (line) runAgent(terminal)
            } else if (line === 'exit') {
              terminals.delete(id)
              emit('terminal.closed', { terminalId: id })
              return
            } else output(terminal, `${line ? `fake shell: ${line}\r\n` : ''}${PROMPT}`)
          } else if (char === '\x7f') {
            if (!terminal.line) continue
            terminal.line = terminal.line.slice(0, -1)
            output(terminal, '\b \b')
          } else if (char === '\x03') {
            terminal.line = ''
            output(terminal, `^C\r\n${terminal.info.agent ? '> ' : PROMPT}`)
          } else if (char >= ' ') {
            terminal.line += char
            output(terminal, char)
          }
        }
      },
      ack: async () => undefined,
      resize: async (id, cols, rows) => void Object.assign(findTerminal(id).info, { cols, rows }),
      rename: (id, title) =>
        reply(() => {
          const terminal = findTerminal(id)
          terminal.info.title = title
          emit('terminal.changed', terminal.info)
        }),
      clear: (id) => reply(() => void (findTerminal(id).buffer = '')),
      close: (id, options) =>
        reply(() => {
          const terminal = findTerminal(id)
          terminals.delete(id)
          if (options?.keep) closed.set(id, terminal)
          emit('terminal.closed', { terminalId: id })
        }),
      reopen: (id) =>
        reply(() => {
          const terminal = closed.get(id) ?? missing('Terminal')
          closed.delete(id)
          terminals.set(id, terminal)
          emit('terminal.changed', terminal.info)
          return terminal.info
        })
    },
    pulls: {
      list: () => reply(() => pulls),
      refresh: () => reply(() => pulls),
      suggest: () => reply(() => ({ title: 'Round totals after tax', body: '- Add checkout summary\n- Round totals after tax', base: 'main', draft: false })),
      create: (id, { title, draft }) =>
        reply(() => {
          const { projectId, branch } = findWorktree(id)
          if (!title.trim()) throw new HiveError('invalid', 'Write a title first.')
          if (branch === 'main') throw new HiveError('invalid', 'This is main itself. Make a branch for the changes first.')
          if (pulls.pulls.some((p) => p.projectId === projectId && p.branch === branch)) throw new HiveError('conflict', 'This branch has a pull request already.')
          const added = pull(projectId, 50 + nextId++, title.trim(), branch ?? '', { state: draft ? 'draft' : 'open', checks: 'running', updatedAt: now() })
          pulls.pulls.unshift(added)
          emit('pulls.changed', pulls)
          return added
        }),
      detail: (projectId, number) =>
        reply(() => {
          const found = pulls.pulls.find((p) => p.projectId === projectId && p.number === number) ?? missing('Pull request')
          const state = found.checks ?? 'passing'
          return {
            pull: found, base: 'main', additions: 120, deletions: 41, head: 'a'.repeat(40), methods: ['merge' as const, 'squash' as const],
            merge: found.state === 'draft' || found.review === 'required' ? ('blocked' as const) : ('ready' as const),
            checks: [{ name: 'CI / check', state: 'passing' as const, url: 'https://github.com' }, { name: 'CI / app', state, url: 'https://github.com' }]
          }
        }),
      merge: (projectId, number) =>
        reply(() => {
          const found = pulls.pulls.find((p) => p.projectId === projectId && p.number === number) ?? missing('Pull request')
          Object.assign(found, { state: 'merged', updatedAt: now() })
          emit('pulls.changed', pulls)
        })
    },
    activity: fakeActivity({
      terminals: () => [...terminals.values()].map((t) => t.info), now, reply,
      emit: (activities) => emit('activity.changed', activities),
      answered: (id) => setAgentState(findTerminal(id), 'working'),
      finished: (id) => setAgentState(findTerminal(id), 'done')
    }),
    openbot: fakeOpenBot({ now, reply, emit: (state) => emit('openbot.changed', state) }),
    agents: {
      list: () => reply(() => agents),
      refresh: () =>
        reply(() => {
          agents = fakeAgents()
          emit('agents.changed', agents)
          return agents
        })
    },
    accounts: {
      list: () => reply(() => accounts),
      setActive: (id) =>
        reply(() => {
          const target = accounts.find((a) => a.id === id) ?? missing('Account')
          if (target.status === 'signed-out') throw new HiveError('signed-out', `${target.label} is signed out.`)
          for (const a of accounts) if (a.provider === target.provider) a.active = a.id === id
          emit('accounts.changed', accounts)
        }),
      rename: (id, label) =>
        reply(() => {
          ;(accounts.find((a) => a.id === id) ?? missing('Account')).label = label
          emit('accounts.changed', accounts)
        }),
      remove: (id) =>
        reply(() => {
          const target = accounts.find((a) => a.id === id) ?? missing('Account')
          if (target.kind === 'system') throw new HiveError('invalid', 'The system login is managed by its own CLI.')
          accounts = accounts.filter((a) => a.id !== id)
          usage = usage.filter((u) => u.accountId !== id)
          const next = accounts.find((a) => a.provider === target.provider)
          if (target.active && next) next.active = true
          emit('accounts.changed', accounts)
          emit('usage.changed', usage)
        }),
      startSignIn: (provider) =>
        reply(() => {
          const signInId = `s-${nextId++}`
          signIns.set(signInId, [
            setTimeout(() => emit('accounts.signIn', { signInId, provider, state: { phase: 'waiting-browser', url: 'https://example.com/login', code: 'HIVE-1234' } }), 300),
            setTimeout(() => {
              signIns.delete(signInId)
              const accountId = `a-${nextId++}`
              accounts.push({ id: accountId, provider, label: 'new@example.com', email: 'new@example.com', plan: 'Pro', kind: 'managed', active: false, status: 'signed-in' })
              usage.push({ accountId, provider, status: 'ok', windows: [{ id: '5h', label: '5h', usedPercent: 0, resetsAt: null }], updatedAt: now(), message: null })
              emit('accounts.changed', accounts)
              emit('usage.changed', usage)
              emit('accounts.signIn', { signInId, provider, state: { phase: 'done', accountId } })
            }, 4000)
          ])
          return { signInId }
        }),
      cancelSignIn: (signInId) =>
        reply(() => {
          const timers = signIns.get(signInId)
          if (!timers) return
          timers.forEach(clearTimeout)
          signIns.delete(signInId)
          emit('accounts.signIn', { signInId, provider: 'claude', state: { phase: 'cancelled' } })
        })
    },
    usage: {
      list: () => reply(() => usage),
      refresh: (accountId) =>
        reply(() => {
          const hit = (id: string) => accountId === undefined || id === accountId
          usage = usage.map((u) => (hit(u.accountId) && u.status !== 'unavailable' ? { ...u, status: 'loading' } : u))
          emit('usage.changed', usage)
          setTimeout(() => {
            usage = usage.map((u) => (u.status === 'loading' ? { ...u, status: 'ok', updatedAt: now(), message: null } : u))
            emit('usage.changed', usage)
          }, 600)
        })
    },
    stats: {
      get: () => reply(() => stats),
      refresh: () =>
        reply(() => {
          stats = { ...stats, updatedAt: now() }
          emit('stats.changed', stats)
        })
    },
    files: {
      list: (_worktreeId, path) =>
        reply(() => {
          const prefix = path ? `${path}/` : ''
          const found = new Map<string, 'file' | 'directory'>()
          for (const key of [...files.keys(), ...Object.keys(fakeImages), ...[...folders].map((f) => `${f}/`)]) {
            if (!key.startsWith(prefix) || key === prefix) continue
            const [name = '', ...rest] = key.slice(prefix.length).split('/')
            found.set(name, rest.length ? 'directory' : 'file')
          }
          return [...found]
            .map(([name, kind]) => ({ name, path: prefix + name, kind, ignored: false }))
            .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
        }),
      read: (_worktreeId, path) =>
        reply(() => {
          const image = fakeImages[path]
          if (!image) return { kind: 'text' as const, text: files.get(path) ?? missing(path), version: version(path), readOnly: false }
          const data = Uint8Array.from(atob(image), (c) => c.charCodeAt(0))
          return { kind: 'image' as const, type: 'image/png', data, size: data.length, version: version(path) }
        }),
      write: (worktreeId, path, text, expected) =>
        reply(() => {
          const matches = expected === null ? !files.has(path) : files.has(path) && expected === version(path)
          if (!matches) throw new HiveError('conflict', `${path} changed on disk.`)
          files.set(path, text)
          versions.set(path, (versions.get(path) ?? 0) + 1)
          emit('files.changed', { worktreeId, paths: [path] })
          return { version: version(path) }
        }),
      createFolder: (worktreeId, path) =>
        reply(() => {
          folders.add(path)
          emit('files.changed', { worktreeId, paths: [path] })
        }),
      rename: (worktreeId, from, to) =>
        reply(() => {
          const moved = [...files].filter(([key]) => key === from || key.startsWith(`${from}/`))
          if (!moved.length && !folders.has(from)) missing(from)
          for (const [key, text] of moved) {
            files.delete(key)
            files.set(to + key.slice(from.length), text)
          }
          if (folders.delete(from)) folders.add(to)
          emit('files.changed', { worktreeId, paths: [from, to] })
        }),
      trash: (worktreeId, path) =>
        reply(() => {
          for (const key of [...files.keys()]) if (key === path || key.startsWith(`${path}/`)) files.delete(key)
          folders.delete(path)
          emit('files.changed', { worktreeId, paths: [path] })
        }),
      reveal: () => reply(() => undefined),
      find: (_worktreeId, query, limit) =>
        reply(() => {
          const fuzzy = (path: string) => {
            let at = -1
            return [...query.toLowerCase()].every((char) => (at = path.toLowerCase().indexOf(char, at + 1)) >= 0)
          }
          return [...files.keys(), ...Object.keys(fakeImages)].filter(fuzzy).slice(0, limit)
        }),
      search: (_worktreeId, { text, caseSensitive, regex, limit }) =>
        reply(() => {
          if (!text) return { matches: [], truncated: false }
          let pattern: RegExp
          try {
            pattern = new RegExp(regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi')
          } catch {
            throw new HiveError('invalid', 'The regular expression is not valid.')
          }
          const matches = [...files].flatMap(([path, body]) =>
            body.split('\n').flatMap((preview, i) =>
              [...preview.matchAll(pattern)].filter((m) => m[0]).map((m) => ({ path, line: i + 1, column: m.index + 1, length: m[0].length, preview, previewStart: 0 }))
            )
          )
          return { matches: matches.slice(0, limit), truncated: matches.length > limit }
        })
    },
    git: {
      status: (id) => reply(() => ({ ...status, branch: findWorktree(id).branch })),
      diff: (_id, path) =>
        reply(() => {
          const after = files.get(path) ?? ''
          return { path, binary: false, before: after ? after.replace(/^.*\n/, '// previous first line\n') : 'export const removed = true\n', after }
        }),
      stage: (id, paths) => reply(() => (move(status.unstaged, status.staged, paths), changed(id))),
      unstage: (id, paths) => reply(() => (move(status.staged, status.unstaged, paths), changed(id))),
      discard: (id, paths) => reply(() => (move(status.unstaged, [], paths), changed(id))),
      commit: (id, message, { amend }) =>
        reply(() => {
          if (!message.trim()) throw new HiveError('invalid', 'Write a commit message first.')
          if (!status.staged.length && !amend) throw new HiveError('invalid', 'There is nothing staged.')
          const [subject = '', ...body] = message.split('\n')
          const previous = log[0]
          const hash = (nextId++).toString(16).padStart(40, 'c')
          if (previous) previous.refs = previous.refs.filter((ref) => ref !== 'main')
          const commit = {
            hash, shortHash: hash.slice(-7), subject, body: body.join('\n').trim(), author: 'Dev', authoredAt: now(), refs: ['main'],
            parents: amend ? (previous?.parents ?? []) : previous ? [previous.hash] : []
          }
          if (amend) log.shift()
          else status.ahead += 1
          log.unshift(commit)
          status.staged = []
          changed(id)
          return commit
        }),
      suggestMessage: () => reply(() => 'Round totals after tax\n\nApply the rate to the net sum instead of each line.'),
      branches: () => reply(() => branches),
      checkout: (id, name) =>
        reply(() => {
          const branch = branches.find((b) => b.name === name) ?? missing('Branch')
          if (branch.worktreeId && branch.worktreeId !== id) throw new HiveError('conflict', `${name} is checked out in another worktree.`)
          for (const b of branches) {
            b.isCurrent = b === branch
            if (b.worktreeId === id) b.worktreeId = null
          }
          branch.worktreeId = id
          findWorktree(id).branch = name
          changed(id)
        }),
      createBranch: (id, name) =>
        reply(() => {
          if (branches.some((b) => b.name === name)) throw new HiveError('conflict', `${name} already exists.`)
          branches.push({ name, isRemote: false, isCurrent: false, upstream: null, worktreeId: null, lastCommitAt: now() })
          emit('git.changed', { worktreeId: id })
        }),
      deleteBranch: (id, name) =>
        reply(() => {
          if (branches.find((b) => b.name === name)?.worktreeId) throw new HiveError('conflict', `${name} is checked out.`)
          branches = branches.filter((b) => b.name !== name)
          emit('git.changed', { worktreeId: id })
        }),
      log: (_id, { limit, skip }) => reply(() => log.slice(skip, skip + limit)),
      commitFiles: () => reply(() => fakeGitStatus().staged),
      fetch: (id) => reply(() => emit('git.changed', { worktreeId: id })),
      pull: (id) => reply(() => ((status.behind = 0), changed(id))),
      push: (id) => reply(() => ((status.ahead = 0), changed(id)))
    },
    review: {
      changes: (id, options) =>
        reply(() => {
          findWorktree(id)
          if (options?.sinceLast) {
            if (!reviewOf(id).lastSentAt) throw new HiveError('not-found', 'No review was sent from here yet.')
            return { base: reviewOf(id).base, from: log.at(-1)!.hash, commits: 0, files: status.unstaged.slice(0, 1) }
          }
          const files = [...status.staged, ...status.unstaged].filter((c, i, all) => all.findIndex((o) => o.path === c.path) === i)
          return { base: reviewOf(id).base ?? 'origin/main', from: log.at(-1)!.hash, commits: 2, files: files.toSorted((a, b) => a.path.localeCompare(b.path)) }
        }),
      get: (id) => reply(() => reviewOf(id)),
      setBase: (id, base) =>
        reply(() => {
          if (base !== null && !branches.some((b) => b.name === base)) missing('Branch')
          setReview(id, { base })
        }),
      saveComment: (id, comment) =>
        reply(() => {
          if (!comment.text.trim()) throw new HiveError('invalid', 'Write the comment first.')
          const { comments } = reviewOf(id)
          const known = comments.some((c) => c.id === comment.id)
          setReview(id, { comments: known ? comments.map((c) => (c.id === comment.id ? comment : c)) : [...comments, comment] })
        }),
      removeComments: (id, ids) => reply(() => setReview(id, { comments: reviewOf(id).comments.filter((c) => !ids.includes(c.id)) })),
      // "draft" in the note stands for an agent that did not take the message.
      send: (id, target, note) =>
        reply(() => {
          if (!reviewOf(id).comments.length) throw new HiveError('invalid', 'There are no comments to send.')
          const terminal = 'terminalId' in target ? findTerminal(target.terminalId) : addTerminal(id, target.agentId, agents.find((a) => a.id === target.agentId)?.name ?? 'Agent')
          const state = terminal.info.agent?.state
          if (state === 'working' || state === 'needs-input') throw new HiveError('conflict', 'That agent is busy. Wait until it is done.')
          const submitted = !note.includes('draft')
          if (submitted) {
            runAgent(terminal)
            setReview(id, { comments: [], lastSentAt: now() })
          } else output(terminal, '[Pasted text +12 lines]')
          return { terminalId: terminal.info.id, submitted }
        })
    },
    browser: {
      // As if the user clicked after a moment. Time enough to see the mode, and to cancel it.
      pick: (contentsId) =>
        new Promise((resolve) => {
          picks.get(contentsId)?.()
          const end = (pick: BrowserPick | null) => {
            clearTimeout(timer)
            if (picks.get(contentsId) === cancel) picks.delete(contentsId)
            resolve(pick)
          }
          const cancel = () => end(null)
          const timer = setTimeout(() => end(fakePick(nextId++)), delayMs * 40)
          picks.set(contentsId, cancel)
        }),
      cancelPick: (contentsId) => reply(() => picks.get(contentsId)?.()),
      // "draft" in the comment stands for an agent that did not take the message.
      send: (id, target, comment) =>
        reply(() => {
          if (!comment.trim()) throw new HiveError('invalid', 'Write what you want the agent to do.')
          const terminal = 'terminalId' in target ? findTerminal(target.terminalId) : addTerminal(id, target.agentId, agents.find((a) => a.id === target.agentId)?.name ?? 'Agent')
          const state = terminal.info.agent?.state
          if (state === 'working' || state === 'needs-input') throw new HiveError('conflict', 'That agent is busy or asking something. Wait until it is done.')
          const submitted = !comment.includes('draft')
          if (submitted) runAgent(terminal)
          else output(terminal, '[Pasted text +20 lines]')
          return { terminalId: terminal.info.id, submitted }
        }),
      clearData: () => reply(() => undefined)
    },
    inbox: {
      get: () => reply(() => inbox),
      refresh: () => reply(() => setInbox({ refreshedAt: now() })),
      connect: (provider, { token, site }) =>
        reply(() => {
          if (provider !== 'github' && !token) throw new HiveError('invalid', 'Paste the token.')
          const connected = { connected: true, account: 'Dev', site: site || null, error: null }
          setInbox({ connections: inbox.connections.map((c) => (c.provider === provider ? { ...c, ...connected } : c)) })
        }),
      disconnect: (provider) =>
        reply(() =>
          setInbox({
            connections: inbox.connections.map((c) => (c.provider === provider ? { ...c, connected: false, account: null, site: null } : c)),
            items: inbox.items.filter((i) => i.provider !== provider)
          })
        ),
      detail: (id) =>
        reply(() => ({
          body: `The total is off by one cent when a cart mixes tax rates.\n\nSteps:\n1. Add two items with different rates\n2. Open checkout\n\nExpected 24.31, got 24.32. (${id})`,
          comments: [
            { id: 'c1', author: 'Maya', body: 'Looks like rounding happens per line and again on the sum.', createdAt: now() - 7_200_000 },
            ...(comments.get(id) ?? []).map((body, i) => ({ id: `own-${i}`, author: 'Dev', body, createdAt: now() }))
          ],
          moreComments: false
        })),
      comment: (id, text) => reply(() => void comments.set(id, [...(comments.get(id) ?? []), text])),
      markRead: (ids) => reply(() => setInbox({ items: inbox.items.map((i) => (ids.includes(i.id) ? { ...i, unread: false } : i)) }))
    },
    automations: {
      list: () => reply(() => automations),
      save: (id, input) =>
        reply(() => {
          if (!input.name.trim() || !input.prompt.trim()) throw new HiveError('invalid', 'Give it a name, what to do, and when.')
          const saved = { ...input, id: id ?? `a-${nextId++}`, nextRunAt: input.enabled ? nextRunAt(input.trigger, now()) : null }
          setAutomations({ automations: id ? automations.automations.map((a) => (a.id === id ? saved : a)) : [...automations.automations, saved] })
          return saved
        }),
      remove: (id) => reply(() => setAutomations({ automations: automations.automations.filter((a) => a.id !== id) })),
      run: (id) =>
        reply(() => {
          const found = automations.automations.find((a) => a.id === id) ?? missing('Automation')
          const tree = findProject(found.projectId).worktrees[0]!
          const terminal = addTerminal(tree.id, found.agentId, found.name)
          const bot = harnesses.find((h) => h.id === found.harnessId)
          if (bot) terminal.info.harness = { id: bot.id, name: bot.name }
          emit('terminal.changed', terminal.info)
          runAgent(terminal)
          const run: AutomationRun = {
            id: `r-${nextId++}`, automationId: id, startedAt: now(), cause: 'manual', status: 'started', note: null, worktreeId: tree.id, terminalId: terminal.info.id
          }
          setAutomations({ runs: [run, ...automations.runs] })
          return run
        })
    },
    board: {
      list: () => reply(() => board),
      save: (id, input) =>
        reply(() => {
          if (!input.title.trim()) throw new HiveError('invalid', 'Give it a title and a project.')
          findProject(input.projectId)
          const before = board.find((c) => c.id === id)
          if (id && !before) missing('Card')
          const saved: Card = before
            ? { ...before, ...input, title: input.title.trim() }
            : { ...input, title: input.title.trim(), id: `c-${nextId++}`, column: 'todo', createdAt: now(), movedAt: now(), startedAt: null, worktreeId: null, terminalId: null, branch: null, mergedPull: null }
          setBoard(before ? board.map((c) => (c.id === id ? saved : c)) : [...board, saved])
          return saved
        }),
      move: (id, to, beforeId) =>
        reply(() => {
          if (!board.some((c) => c.id === id)) missing('Card')
          placeCard(id, to, beforeId)
        }),
      remove: (ids) => reply(() => setBoard(board.filter((c) => !ids.includes(c.id)))),
      overlaps: () => reply(() => cardOverlaps(board, fakeTouched())),
      start: async (id) => {
        // Long enough to see that it is starting.
        await new Promise((resolve) => setTimeout(resolve, delayMs * 15))
        return reply(() => {
          const card = board.find((c) => c.id === id) ?? missing('Card')
          if (terminals.has(card.terminalId ?? '')) throw new HiveError('conflict', 'Its agent is open already.')
          const project = findProject(card.projectId)
          let tree = card.place === 'checkout' || !project.isGitRepo ? project.worktrees[0]! : project.worktrees.find((w) => w.id === card.worktreeId)
          if (!tree) {
            const name = card.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
            tree = { id: `w-${nextId++}`, projectId: project.id, name, path: `/home/dev/code/.hive-worktrees/${name}`, branch: name, isPrimary: false, changes: { files: 0, additions: 0, deletions: 0 } }
            project.worktrees.push(tree)
            emit('projects.changed', projects)
          }
          const harness = harnesses.find((h) => h.id === card.harnessId)
          const terminal = addTerminal(tree.id, card.agentId, card.title)
          if (harness) terminal.info.harness = { id: harness.id, name: harness.name }
          if (harness?.accountId && terminal.info.agent) terminal.info.agent = { ...terminal.info.agent, accountId: harness.accountId }
          emit('terminal.changed', terminal.info)
          placeCard(id, 'doing', card.column === 'doing' ? id : firstIn(board, 'doing'), { worktreeId: tree.id, terminalId: terminal.info.id, startedAt: now(), branch: tree.isPrimary ? null : tree.branch })
          runAgent(terminal)
          return board.find((c) => c.id === id)!
        })
      }
    },
    harnesses: {
      open: (id, worktreeId) =>
        reply(() => {
          const harness = harnesses.find((h) => h.id === id) ?? missing('Bot')
          const open = [...terminals.values()].findLast((t) => t.info.harness?.id === id)
          if (open) return open.info
          if (!worktreeId) throw new HiveError('invalid', 'Select a worktree for it to work in.')
          const terminal = addTerminal(worktreeId, 'claude', harness.name)
          terminal.info.harness = { id, name: harness.name }
          setTimeout(() => setAgentState(terminal, 'idle'), 300)
          emit('terminal.changed', terminal.info)
          return terminal.info
        }),
      list: () => reply(() => harnesses),
      save: (id, input) =>
        reply(() => {
          if (!input.name.trim() || !input.instructions.trim()) throw new HiveError('invalid', 'Give it a name and instructions.')
          const saved = { ...input, id: id ?? `h-${nextId++}` }
          setHarnesses(id ? harnesses.map((h) => (h.id === id ? saved : h)) : [...harnesses, saved])
          return saved
        }),
      remove: (id) =>
        reply(() => {
          if ([...terminals.values()].some((t) => t.info.harness?.id === id)) throw new HiveError('conflict', 'This bot has an open terminal. Close it first.')
          setHarnesses(harnesses.filter((h) => h.id !== id))
        }),
      models: (agentId) => reply(() => agentId === 'codex' ? [] : agentId === 'opencode' ? [
        'deepseek/deepseek-chat', 'deepseek/deepseek-reasoner', 'moonshotai/kimi-k2', 'openrouter/qwen/qwen3-coder', 'zai/glm-5'
      ].map((id) => ({ id, name: id })) : [
        { id: 'opus', name: 'Opus 5.6' }, { id: 'sonnet', name: 'Sonnet 5.6' }, { id: 'fable', name: 'Fable 5.2' }, { id: 'haiku', name: 'Haiku 5.5' },
        { id: 'claude-opus-5-5', name: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' }
      ])
    },
    voice: {
      get: () => reply(() => voice),
      download: async () => {
        for (let percent = 0; percent < 100; percent += 10) await reply(() => setVoice({ ...voice, phase: 'downloading', percent }))
        setVoice({ phase: 'ready', percent: null, bytes: 0 })
      },
      remove: () => reply(() => setVoice({ phase: 'missing', percent: null, bytes: 36_000_000 })),
      start: () => reply(() => {
        if (voice.phase !== 'ready') throw new HiveError('not-installed', 'Speech recognition is not downloaded for this language.')
        heard = 0
        return 'dictation'
      }),
      hear: (_id, audio) => reply(() => {
        heard += audio.length
        return 'Add a test for the tax of each line.'.split(' ').slice(0, Math.floor(heard / 6_000)).join(' ')
      }),
      cancel: () => reply(() => {})
    },
    updates: {
      get: () => reply(() => update),
      check: () => reply(() => setUpdate({ phase: 'available', version: '9.9.9' })),
      download: async () => {
        for (let percent = 0; percent < 100; percent += 10) await reply(() => setUpdate({ phase: 'downloading', percent }))
        setUpdate({ phase: 'ready', percent: null })
      },
      install: () => reply(() => setUpdate({ phase: 'none', version: null }))
    },
    settings: {
      get: () => reply(() => settings),
      update: (patch) =>
        reply(() => {
          settings = applySettingsPatch(settings, patch)
          emit('settings.changed', settings)
          return settings
        }),
      reset: (name) =>
        reply(() => {
          settings = { ...settings, [name]: DEFAULT_SETTINGS[name] }
          emit('settings.changed', settings)
          return settings
        })
    },
    on: (event, listener) => {
      const set = listeners.get(event) ?? new Set()
      listeners.set(event, set)
      set.add(listener as (payload: never) => void)
      return () => void set.delete(listener as (payload: never) => void)
    }
  }
}
