import { randomUUID } from 'node:crypto'
import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { HiveError, type AgentId, type AgentState, type CreateTerminal, type HiveApi, type Settings, type TerminalInfo, type Worktree } from '@shared/contract'
import type { HostEvent, SavedScreen, SessionState, SpawnSpec } from '../../pty-host/protocol'
import type { Status } from '../../pty-host/status'
import type { RunningTerminal } from './activity/activity'
import type { AgentSignals, Signal } from './agent-signals'
import type { Agents } from './agents'
import { resolveCommand, shellCommand } from './command'
import { codexConversation, newestCodexConversation, newOpenCodeSession } from './conversations'
import type { Emit } from './events'
import type { HostClient } from './host-client'
import type { Harnesses } from './harnesses'
import type { JsonFile } from './json-file'
import { hasConversation, lastAnswer } from './last-answer'
import type { Accounts } from './accounts/accounts'
import { loginShell, type Env } from './shell-env'
import type { ClosedTerminals, State, Talks, TerminalRecord } from './state'
import type { AgentProcess } from './activity/processes'
import { agentIn, foreground, quote, startAgain, typedAgent } from './typed-agent'

/** An agent with no output for this long is considered to be waiting for the user. */
const QUIET_MS = 3_000
/** An agent that reports its own state can think for longer without drawing. */
const QUIET_REPORTING_MS = 8_000
/** Output this long is work. Less is a menu or a redraw after Enter. */
const WORK_MS = 2_000
/** A resumed conversation that fails sooner than this no longer exists. */
const RESUME_FAILED_MS = 10_000
const MAX_HOST_SCROLLBACK = 10_000
/** Long enough to undo a slip, short enough that a closed server soon frees its port. */
const KEEP_MS = 60_000
const MAX_CLOSED = 50
const CAPTURE_MS = 1_000
/** An Enter that comes with pasted text can be taken as part of it. */
const PASTE_MS = 400
/** How soon an agent says that it got a message. */
const TAKEN_MS = 5_000
/** How often shells are asked which agent the user typed. A restart of the computer gives no warning. */
const TYPED_MS = 5_000
/** An agent shows up this long after the Enter that starts it, and leaves after the key that ends it. */
const SOON_MS = 500
/** Claude Code runs the hooks of the user before it leaves. */
const LEAVE_MS = 15_000

/** Exit code for a process that went away with the host. */
const HOST_LOST = -1

const isFinished = ({ agent, exitCode }: TerminalInfo): boolean =>
  exitCode !== null && exitCode !== HOST_LOST && (!agent || exitCode === 0)

type Live = {
  info: TerminalInfo
  renamed: boolean
  /** No process yet: restored from the last run, and started when first shown. */
  dormant: boolean
  starting: Promise<void> | null
  /** Set by Enter. Output alone can be a redraw after a resize. */
  prompted: boolean
  quiet: NodeJS.Timeout | null
  lastOutput: number
  /** The agent's own id for the conversation. */
  sessionId: string | null
  /** Goes on with the agent the user typed into this shell. */
  typed: string | null
  /** The last look found no agent. One is not enough to forget it, because it may be starting. */
  typedMissed: boolean
  /** The conversation of the agent typed into it, while it runs. */
  typedSession: string | null
  /** Looks for such an agent after a key that may have started or ended one. */
  soon: NodeJS.Timeout | null
  resumedAt: number
  pid: number | null
  /** Where Codex keeps its conversations, and since when this one can be among them. */
  codex: { home: string; since: number } | null
  /** It speaks the status protocol, so nothing has to be guessed from its output. */
  reports: boolean
  /** It said something since it started, so it is past its first questions. */
  ready: boolean
  /** The user pressed Escape or Ctrl+C in this turn. */
  interrupted: boolean
  /** There may be unsent text in its message box. Also true when Hive was closed and cannot know. */
  drafting: boolean
  /** A window shows it. */
  attached: boolean
  /** Put on the screen before the process starts. */
  screen: string | null
  /** Where a closed shell was. */
  folder: string | null
  /** Another agent opened it, so it starts with the command for that. */
  called: boolean
  harnessId: string | null
  /** For one task, and not the conversation of the user with its bot. */
  task: boolean
}
/** Closed by the user, and still here in case they want it back. */
type Closed = { entry: Live; timer: NodeJS.Timeout | null; ending: Promise<void> | null }

/** `answer` is null until it ends a turn. */
export type CalledAgent = { /** Of its terminal, while it is open. */ id: string | null; agentId: AgentId; state: AgentState; answer: () => Promise<string | null> }

type Deps = {
  store: JsonFile<State>
  /** What was closed and can come back. Without it, that ends with Hive. */
  closedStore?: JsonFile<ClosedTerminals>
  /** Where each bot left off. Without it, that ends with its terminal. */
  talks?: JsonFile<Talks>
  /** Where the host keeps the screens of open terminals. Without it they end with the host. */
  screens?: string
  /** A folder with commands for what runs in a terminal. After the user's own in PATH. */
  bin?: string
  env: Promise<Env>
  settings: () => Settings
  emit: Emit
  agents: Agents
  worktree: (id: string) => Worktree
  host: Pick<HostClient, 'call' | 'ensure'>
  /** Without it shells start with the CLI's own login, and nobody knows which one an agent in them uses. */
  accounts?: Pick<Accounts, 'forShell' | 'accountAt' | 'forAgent' | 'prefix'>
  /** Without it every agent is judged by its output alone. */
  signals?: AgentSignals
  harnesses?: Pick<Harnesses, 'find' | 'launch' | 'forget'>
  /** How long a closed process goes on. */
  keepMs?: number
  /** How often to look for agents typed into shells. */
  typedMs?: number
}

const size = (value: number, fallback: number) =>
  Number.isFinite(value) ? Math.min(1000, Math.max(2, Math.floor(value))) : fallback

/** Agents put a spinner or status glyph in front of their title. It changes many times a second. */
export const cleanTitle = (title: string): string =>
  title.replace(/[\p{Cc}]/gu, '').replace(/^[^\p{L}\p{N}~/.([{<"']+/u, '').trim().slice(0, 200)

/** Windows names a console after its program until something sets a title: `C:\\…\\cmd.exe - npm run dev`. */
export const programIn = (title: string): string | null => {
  const match = /^(?:[\p{L} ]+: +)?[a-z]:\\(?:[^\\]+\\)*([^\\]+?)\.(?:exe|cmd|bat|com)(?: +- +(.+))?$/iu.exec(title.trim())
  return match && (match[2] ?? match[1]!)
}

/** Shells usually announce `user@host:/long/path`. The folder is the part that tells tabs apart. */
export const shellTitle = (title: string): string => {
  const program = programIn(title)
  if (program !== null) return program
  const path = /^[^\s@]+@[^\s:]+:\s*(.+)$/.exec(title)?.[1]
  return path ? path.replace(/\/+$/, '').split('/').at(-1) || '/' : title
}

const recordOf = ({ info, renamed, sessionId, typed, called, harnessId, task }: Live): TerminalRecord => ({
  id: info.id, worktreeId: info.worktreeId, cwd: info.cwd, agentId: info.agent?.id ?? null,
  title: info.title, renamed, cols: info.cols, rows: info.rows,
  accountId: info.agent?.accountId ?? null, sessionId, typed, ...(called ? { called } : {}), ...(harnessId ? { harnessId } : {}), ...(task ? { task } : {})
})

async function readScreen(path: string): Promise<{ screen: string | null; cwd: string | null }> {
  try {
    const { screen, cwd } = JSON.parse(await readFile(path, 'utf8')) as Partial<SavedScreen>
    return { screen: typeof screen === 'string' ? screen : null, cwd: typeof cwd === 'string' ? cwd : null }
  } catch {
    return { screen: null, cwd: null }
  }
}

export class Terminals {
  private readonly live = new Map<string, Live>()
  private readonly closed = new Map<string, Closed>()
  private readonly moving = new Set<string>()
  /** What agents said while their terminal was starting. */
  private readonly early = new Map<string, Signal>()
  private readonly opening = new Map<string, Promise<TerminalInfo>>()
  private leaving = false
  private looking: NodeJS.Timeout | null = null

  constructor(private readonly deps: Deps) {}

  /** Joins what was saved with what is still running. Call once, before the window loads. */
  async restore(): Promise<void> {
    // Without the host nothing runs, but what was saved still has to be there. Any use of it tries again.
    const sessions = await this.deps.host.ensure().catch((error: unknown) => {
      console.error('[hive] the terminal service is not there', error)
      return []
    })
    const running = new Map(sessions.map((s) => [s.id, s]))
    const restoreAll = this.deps.settings().general.restoreSession
    for (const record of this.deps.store.value.terminals) {
      const session = running.get(record.id)
      running.delete(record.id)
      if (!session && !restoreAll) continue
      const { info } = this.add(record, session ?? null)
      if (!isFinished(info)) continue
      this.live.delete(info.id)
      await this.deps.host.call('kill', { id: info.id }).catch(() => {})
    }
    for (const { terminal, screen, folder } of this.deps.closedStore?.value ?? []) {
      if (this.live.has(terminal.id)) continue
      const entry = { ...this.build(terminal, null), screen, folder }
      this.closed.set(terminal.id, { entry, timer: null, ending: null })
    }
    // Nothing on screen could ever reach these. The last window may have been ending them already.
    for (const id of running.keys()) await this.deps.host.call('kill', { id }).catch(() => {})
    const { screens } = this.deps
    for (const name of screens ? await readdir(screens).catch(() => []) : []) {
      if (!this.known(name.replace(/\.json(\.tmp)?$/, ''))) await rm(join(screens!, name), { force: true })
    }
    this.save()
    this.look()
    this.deps.signals?.watch([...this.live.keys()], (signal) => this.onSignal(signal))
  }

  private add(record: TerminalRecord, session: SessionState | null): Live {
    const entry = this.build(record, session)
    this.live.set(record.id, entry)
    if (session?.status && session.exitCode === null) this.onStatus(entry, session.status)
    return entry
  }

  private build(record: TerminalRecord, session: SessionState | null): Live {
    const harness = record.harnessId ? this.deps.harnesses?.find(record.harnessId) : null
    return {
      info: {
        id: record.id, worktreeId: record.worktreeId, title: record.title, cwd: record.cwd,
        cols: session?.cols ?? record.cols, rows: session?.rows ?? record.rows, exitCode: session?.exitCode ?? null,
        agent: record.agentId && { id: record.agentId, state: session?.exitCode != null ? 'exited' : 'idle', accountId: record.accountId, since: Date.now() },
        shellAgent: null, shellAccountId: null, ...(harness ? { harness: { id: harness.id, name: harness.name } } : {})
      },
      harnessId: record.harnessId ?? null, task: record.task ?? false, soon: null, renamed: record.renamed, dormant: !session, starting: null, prompted: false, quiet: null,
      lastOutput: 0, sessionId: record.sessionId, typed: record.typed, typedMissed: false, typedSession: null, resumedAt: 0,
      pid: session?.pid ?? null, codex: null, reports: false, ready: false, interrupted: false, drafting: !!session, attached: false, screen: null, folder: null, called: record.called ?? false
    }
  }

  private save(): void {
    const { store } = this.deps
    store.set({ ...store.value, terminals: [...this.live.values()].map(recordOf) })
  }

  private saveClosed(): void {
    this.deps.closedStore?.set([...this.closed.values()].map(({ entry }) => ({ terminal: recordOf(entry), screen: entry.screen, folder: entry.folder })))
  }

  private shell = (env: Env) => shellCommand(this.deps.settings().terminal.shell.trim(), loginShell(), env)

  private find(id: string): Live {
    const entry = this.live.get(id)
    if (!entry) throw new HiveError('not-found', 'That terminal is closed.')
    return entry
  }

  /** Also one that was closed and may come back. */
  private known = (id: string): Live | undefined => this.live.get(id) ?? this.closed.get(id)?.entry

  private all = (): Live[] => [...this.live.values(), ...[...this.closed.values()].map((c) => c.entry)]

  private changed(entry: Live): void {
    if (this.live.has(entry.info.id)) this.deps.emit('terminal.changed', { ...entry.info })
  }

  private setState(entry: Live, state: AgentState): void {
    const { agent } = entry.info
    if (!agent || agent.state === state) return
    // Interrupted: nobody will say how they went.
    if (state !== 'working' && entry.info.checks === 'running') entry.info.checks = undefined
    entry.info.agent = { ...agent, state, since: Date.now() }
    this.changed(entry)
  }

  private noteOutput(entry: Live): void {
    const { agent } = entry.info
    if (!agent || entry.reports || !entry.prompted || entry.info.exitCode !== null) return
    this.setState(entry, 'working')
    entry.lastOutput = Date.now()
    const reports = this.deps.signals?.covers(agent.id) ?? false
    if (entry.quiet) clearTimeout(entry.quiet)
    entry.quiet = setTimeout(() => {
      entry.prompted = false
      const worked = entry.lastOutput - (entry.info.agent?.since ?? 0) >= WORK_MS
      // One that reports would have said it was done, so silence means the user stopped it.
      if (entry.info.exitCode === null) this.setState(entry, worked && !reports ? 'done' : 'idle')
    }, reports ? QUIET_REPORTING_MS : QUIET_MS)
  }

  /** What the agent says about itself wins over what its output suggests. */
  private onSignal(signal: Signal): void {
    const { terminalId, state, sessionId, checks } = signal
    const entry = this.known(terminalId)
    if (!entry?.info.agent) return
    // A quick one can speak before the host said that it started. What it said last is heard then.
    if (entry.dormant && entry.starting) return void this.early.set(terminalId, signal)
    if (entry.info.exitCode !== null || entry.dormant) return
    if (sessionId && sessionId !== entry.sessionId) {
      entry.sessionId = sessionId
      this.save()
    }
    entry.ready = true
    // Nobody wrote in it yet, so the bot still goes on with the one before.
    if (state === 'ready') return
    this.rememberTalk(entry)
    if ((entry.info.checks ?? null) !== checks) {
      entry.info.checks = checks ?? undefined
      this.changed(entry)
    }
    entry.prompted = state === 'working'
    if (state === 'working') return this.noteOutput(entry)
    if (entry.quiet) clearTimeout(entry.quiet)
    this.setState(entry, state)
  }

  private onStatus(entry: Live, { state, ids }: Status): void {
    const { agent } = entry.info
    // Claude Code's hooks say the same, and which conversation it is.
    if (!agent || agent.id === 'claude' || entry.info.exitCode !== null) return
    entry.reports = true
    if (entry.quiet) clearTimeout(entry.quiet)
    const sessions = ids.filter((id) => id.startsWith('ses_'))
    if (agent.id === 'opencode' && sessions.length === 1 && sessions[0] !== entry.sessionId) {
      entry.sessionId = sessions[0]!
      this.save()
    }
    if (state === 'working') {
      // After a question it is still the same turn.
      if (agent.state !== 'working' && agent.state !== 'needs-input') entry.interrupted = false
      this.setState(entry, 'working')
    } else if (state === 'blocked') this.setState(entry, 'needs-input')
    else if (state === 'done' || state === 'error') this.setState(entry, 'done')
    // OpenCode goes from working to idle and never says done.
    else if (agent.id === 'opencode' && agent.state === 'working' && !entry.interrupted) this.setState(entry, 'done')
    else if (agent.state !== 'done') this.setState(entry, 'idle')
    void this.learnConversation(entry)
  }

  private async learnConversation(entry: Live): Promise<void> {
    if (entry.info.agent?.id !== 'codex' || entry.pid === null || entry.dormant) return
    const taken = new Set(this.all().filter((other) => other !== entry).map((other) => other.sessionId))
    const id = process.platform === 'linux'
      ? await codexConversation(entry.pid).catch(() => null)
      : entry.codex && !entry.sessionId ? await newestCodexConversation(entry.codex.home, entry.info.cwd, entry.codex.since, taken).catch(() => null) : null
    if (!id || id === entry.sessionId) return
    entry.sessionId = id
    // Codex has none before the first message.
    this.rememberTalk(entry)
    this.save()
  }

  private look(): void {
    if (this.leaving || !['linux', 'win32'].includes(process.platform)) return
    this.looking = setTimeout(() => {
      void Promise.all([...this.live.values()].map((entry) => this.learnTyped(entry).catch(() => {}))).finally(() => this.look())
    }, this.deps.typedMs ?? TYPED_MS)
    this.looking.unref()
  }

  private async learnTyped(entry: Live): Promise<void> {
    const { pid, info } = entry
    if (info.agent || pid === null || entry.dormant || info.exitCode !== null) return
    const found = await agentIn(pid)
    const base = await this.deps.env
    // Whoever sees it can move it to another account, which Windows has no way to do.
    if (process.platform === 'linux') this.showShellAgent(entry, pid, found, base)
    const account = this.accountOf(found, base)
    const conversation = await typedAgent(found, base, account !== null && !account.startsWith('system-'))
    const typed = conversation?.command ?? null
    // When the computer shuts down the agent can end before its shell does.
    if (this.leaving || entry.pid !== pid || info.exitCode !== null) return
    entry.typedSession = conversation?.sessionId ?? null
    const missed = typed === null
    if (missed && !entry.typedMissed) {
      entry.typedMissed = true
      return
    }
    entry.typedMissed = missed
    if (typed === entry.typed) return
    entry.typed = typed
    this.save()
  }

  private accountOf = (found: AgentProcess | null, base: Env): string | null =>
    found && (this.deps.accounts?.accountAt(found.agent, found.env, base) ?? null)

  private showShellAgent(entry: Live, pid: number, found: AgentProcess | null, base: Env): void {
    const { info } = entry
    const agent = found?.agent ?? null
    const account = this.accountOf(found, base)
    // It may have ended or started again while /proc was read.
    if (this.leaving || entry.pid !== pid || info.exitCode !== null || (info.shellAgent === agent && info.shellAccountId === account)) return
    info.shellAgent = agent
    info.shellAccountId = account
    this.changed(entry)
  }

  private async moveAgent(entry: Live): Promise<void> {
    const { info, pid } = entry
    const { accounts } = this.deps
    if (process.platform !== 'linux' || !accounts || info.agent || pid === null || entry.dormant || info.exitCode !== null) return
    const base = await this.deps.env
    const found = await agentIn(pid)
    const from = this.accountOf(found, base)
    // A login of the user's own stays.
    if (!found || from === null || accounts.forAgent(found.agent, null)?.id === from) return
    const again = await startAgain(found, base)
    if (again === null) return
    const group = await foreground(found.pid)
    if (!group || group.own !== group.front) throw new HiveError('conflict', `${info.title} has a paused agent. Go back to it first.`)
    process.kill(found.pid, 'SIGTERM')
    const limit = Date.now() + LEAVE_MS
    for (;;) {
      const shell = await foreground(pid)
      if (!shell || entry.pid !== pid || info.exitCode !== null) return
      if (shell.own === shell.front) break
      if (Date.now() > limit) throw new HiveError('conflict', `The agent in ${info.title} did not close.`)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    // First clears what was typed while it closed, or that would become part of the command.
    const line = `\x15env ${accounts.prefix(found.agent, base).map((part) => (part === '-u' ? part : quote(part))).join(' ')} ${again}\r`
    await this.deps.host.call('write', { id: info.id, data: line })
    this.lookSoon(entry, '\r')
  }

  private lookSoon(entry: Live, data: string): void {
    if (entry.info.agent || entry.soon || process.platform !== 'linux' || !/[\r\x03\x04]/.test(data)) return
    entry.soon = setTimeout(() => {
      entry.soon = null
      const { pid } = entry
      if (pid !== null) void Promise.all([agentIn(pid), this.deps.env]).then(([found, base]) => this.showShellAgent(entry, pid, found, base)).catch(() => {})
    }, SOON_MS)
    entry.soon.unref()
  }

  /** Typing answers a question or starts the next turn. Escape sequences can be the terminal itself talking. */
  private noteInput(entry: Live, data: string): void {
    const { agent } = entry.info
    if (!agent) return
    // Enter sends what was there. Arrows bring old messages back, and the rest of what starts with Escape is mostly the terminal itself.
    if (data.endsWith('\r') && !data.startsWith('\x1b')) entry.drafting = false
    else if (!data.startsWith('\x1b') || /^\x1b(\[200~|[[O][AB]$|\r)/.test(data)) entry.drafting = true
    if (data === '\x1b' || data === '\x03') entry.interrupted = true
    if (entry.reports) {
      if (agent.state === 'done' && !data.startsWith('\x1b')) this.setState(entry, 'idle')
      return
    }
    const asked = agent.state === 'needs-input'
    if (data === '\x1b' && asked) return this.setState(entry, 'idle')
    if (data.startsWith('\x1b') && !data.includes('\r')) return
    if (agent.state === 'done') this.setState(entry, 'idle')
    if (asked ? /^[\r1-9yapn]/i.test(data) : data.includes('\r') && agent.id !== 'claude') entry.prompted = true
  }

  private start(entry: Live, command?: string, prompt?: string, name?: string): Promise<void> {
    entry.starting ??= this.spawn(entry, command, prompt, name).finally(() => {
      entry.starting = null
      const said = this.early.get(entry.info.id)
      if (this.early.delete(entry.info.id)) this.onSignal(said!)
    })
    return entry.starting
  }

  private async spawn(entry: Live, command?: string, prompt?: string, name?: string): Promise<void> {
    const { info } = entry
    const settings = this.deps.settings()
    const isFolder = (path: string) => stat(path).then((s) => s.isDirectory(), () => false)
    if (!(await isFolder(info.cwd))) {
      throw new HiveError('not-found', `${info.cwd} no longer exists.`)
    }
    if (entry.harnessId && info.agent?.id === 'opencode' && !(await this.deps.agents.isOpenCode2())) throw new HiveError('invalid', 'Bots need OpenCode 2 or newer. Update it with: opencode upgrade')
    const harness = entry.harnessId && this.deps.harnesses ? this.deps.harnesses.launch(entry.harnessId, info.id, info.agent?.accountId ?? null) : null
    const launch = info.agent ? await this.deps.agents.launch(info.agent.id, { prompt, name, called: entry.called, readOnly: info.agent.id === 'codex' && !!harness?.readOnly, args: this.deps.signals?.args(info.agent.id, harness?.settings) ?? [], over: harness?.args ?? [], accountId: info.agent.accountId, resume: entry.sessionId }) : { ...this.shell(await this.deps.env), env: { ...(await this.deps.env), ...this.deps.accounts?.forShell(await this.deps.env) }, accountId: null }
    const program = resolveCommand(launch.file, launch.args, launch.env)
    if (info.agent) info.agent = { ...info.agent, accountId: launch.accountId }
    if (info.agent && entry.sessionId) entry.resumedAt = Date.now()
    const saveTo = this.deps.screens && join(this.deps.screens, `${info.id}.json`)
    const saved = entry.screen === null && saveTo ? await readScreen(saveTo) : { screen: entry.screen, cwd: entry.folder }
    const cwd = !info.agent && saved.cwd && (await isFolder(saved.cwd)) ? saved.cwd : info.cwd
    // An agent that goes on with its conversation draws it again by itself.
    const typed = !info.agent && command === undefined ? entry.typed : null
    const screen = typed || (info.agent && entry.sessionId) ? null : saved.screen
    const input = command ?? typed
    const spec: SpawnSpec = {
      id: info.id, file: program.file, args: program.verbatim ? program.args.join(' ') : program.args, cwd, cols: info.cols, rows: info.rows,
      scrollback: Math.min(settings.terminal.scrollback, MAX_HOST_SCROLLBACK),
      env: {
        ...launch.env, PWD: cwd, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Hive', HIVE_TERMINAL_ID: info.id,
        // Lets Claude Code keep a task list, also when typed into a shell. Flow shows what is left of it.
        CLAUDE_CODE_ENABLE_TODO_TOOLS: launch.env['CLAUDE_CODE_ENABLE_TODO_TOOLS'] ?? '1',
        ...(this.deps.bin && { PATH: [launch.env['PATH'], this.deps.bin].filter(Boolean).join(delimiter) }),
        ...(info.agent && this.deps.signals?.env(info.id)), ...harness?.env
      },
      ...(input && !info.agent ? { initialInput: input } : {}),
      ...(screen ? { screen } : {}),
      ...(saveTo ? { saveTo } : {})
    }
    entry.reports = false
    entry.ready = false
    entry.drafting = false
    entry.codex = info.agent?.id === 'codex' ? { home: launch.env['CODEX_HOME'] || join(homedir(), '.codex'), since: Date.now() } : null
    // Windows may say it before this call returns, and then the answer has the older one.
    entry.pid = null
    const { pid } = await this.deps.host.call('spawn', spec)
    entry.pid ??= pid || null
    entry.screen = null
    entry.folder = null
    entry.dormant = false
    info.exitCode = null
    info.checks = undefined
    info.shellAgent = null
    info.shellAccountId = null
    entry.typedSession = null
    if (!this.live.has(info.id)) await this.deps.host.call('kill', { id: info.id })
  }

  onHostEvent(event: HostEvent): void {
    const entry = this.known(event.id)
    if (!entry) return
    if (event.event === 'pid') return void (entry.pid = event.pid)
    if (event.event === 'data') {
      if (this.live.has(event.id)) this.deps.emit('terminal.data', { terminalId: event.id, data: event.data, seq: event.seq })
      this.noteOutput(entry)
    } else if (event.event === 'activity') this.noteOutput(entry)
    else if (event.event === 'title') {
      const cleaned = cleanTitle(event.title)
      if (entry.info.agent && programIn(cleaned) !== null) return
      const title = entry.info.agent ? cleaned : shellTitle(cleaned)
      if (entry.renamed || !title || title === entry.info.title) return
      entry.info.title = title
      this.changed(entry)
      this.save()
    } else if (event.event === 'status') this.onStatus(entry, event.status)
    else if (event.event === 'notice') {
      const state = !entry.reports && entry.info.agent && this.deps.signals?.fromNotice(entry.info.agent.id, event.text)
      if (state) this.onSignal({ terminalId: event.id, state, sessionId: null, checks: null })
      void this.learnConversation(entry)
    } else this.exited(entry, event.exitCode, event.killed)
  }

  private exited(entry: Live, exitCode: number, killed = false): void {
    if (entry.quiet) clearTimeout(entry.quiet)
    entry.info.exitCode = exitCode
    entry.info.shellAgent = null
    entry.info.shellAccountId = null
    // Trying the same conversation again would fail the same way.
    if (exitCode !== 0 && exitCode !== HOST_LOST && !killed && !this.leaving && !entry.interrupted && Date.now() - entry.resumedAt < RESUME_FAILED_MS) {
      entry.sessionId = null
      this.save()
    }
    if (entry.info.checks === 'running') entry.info.checks = undefined
    if (entry.info.agent) entry.info.agent = { ...entry.info.agent, state: 'exited', since: Date.now() }
    if (!this.live.has(entry.info.id)) return void this.end(entry.info.id)
    // Leaving a shell, or an agent that ended well, closes its pane. A failure stays on screen to be read.
    // One that something else ended, such as a shutdown, was not closed by the user.
    if (isFinished(entry.info) && !killed && !this.leaving) void this.api.close(entry.info.id)
    else this.changed(entry)
  }

  /** The host died, and every process with it. */
  onHostLost(): void {
    for (const entry of this.all()) {
      if (!entry.dormant && entry.info.exitCode === null) this.exited(entry, HOST_LOST)
    }
  }

  /** Also terminals that are not running yet, because they start with the account they had. */
  usesAccount = (accountId: string): boolean => this.all().some(({ info }) => info.agent?.accountId === accountId || info.shellAccountId === accountId)

  usesHarness = (id: string): boolean => [...this.live.values()].some((entry) => entry.harnessId === id)

  /** Which login each known conversation runs under, so stats can tell accounts apart in logs that do not say. */
  conversations = (): { agentId: AgentId; sessionId: string; accountId: string | null }[] =>
    this.all().flatMap(({ info, sessionId, typedSession }) => {
      if (info.agent) return sessionId ? [{ agentId: info.agent.id, sessionId, accountId: info.agent.accountId }] : []
      return info.shellAgent && typedSession && info.shellAccountId ? [{ agentId: info.shellAgent, sessionId: typedSession, accountId: info.shellAccountId }] : []
    })

  /** Those with a process, also plain shells, where the user may have typed an agent. */
  running = (): RunningTerminal[] =>
    [...this.live.values()].flatMap(({ info, pid, dormant }) => (dormant || pid === null || info.exitCode !== null ? [] : [{
      terminalId: info.id, worktreeId: info.worktreeId, title: info.title, pid, agent: info.agent
    }]))

  async closeFor(worktreeIds: string[]): Promise<void> {
    const ids = [...this.live.values()].filter((t) => worktreeIds.includes(t.info.worktreeId)).map((t) => t.info.id)
    const gone = [...this.closed.values()].filter((c) => worktreeIds.includes(c.entry.info.worktreeId)).map((c) => c.entry.info.id)
    await Promise.all([...ids.map((id) => this.api.close(id)), ...gone.map((id) => this.discard(id))])
  }

  /** Keeps a closed terminal for `reopen`. */
  private async keep(entry: Live): Promise<void> {
    const { id } = entry.info
    const running = !entry.dormant && entry.info.exitCode === null
    const timer = running ? setTimeout(() => void this.end(id), this.deps.keepMs ?? KEEP_MS) : null
    this.closed.set(id, { entry, timer, ending: null })
    if (this.closed.size > MAX_CLOSED) void this.discard(this.closed.keys().next().value!)
    this.saveClosed()
    if (!running) return void this.end(id)
    void this.deps.host.call('detach', { id }).catch(() => {})
    // Before the tab goes, because the user may quit right after. A host that hangs does not hold the tab.
    await Promise.race([this.capture(entry), new Promise((resolve) => setTimeout(resolve, CAPTURE_MS))])
    this.saveClosed()
  }

  private async capture(entry: Live): Promise<void> {
    const { id } = entry.info
    await this.learnConversation(entry)
    await this.learnTyped(entry).catch(() => {})
    if (entry.info.agent && entry.sessionId) return
    const screen = await this.deps.host.call('snapshot', { id }).catch(() => null)
    // The host just saved it, where a shell can be asked or tells.
    const folder = this.deps.screens ? (await readScreen(join(this.deps.screens, `${id}.json`))).cwd : null
    // It may have been reopened meanwhile.
    if (screen !== null && this.closed.get(id)?.entry === entry) Object.assign(entry, { screen, folder })
  }

  /** Ends the process of a closed terminal, and keeps what a new one needs to look and go on like it. */
  private end(id: string): Promise<void> {
    const closed = this.closed.get(id)
    if (!closed) return Promise.resolve()
    const { entry } = closed
    if (closed.timer) clearTimeout(closed.timer)
    return (closed.ending ??= (async () => {
      if (entry.dormant) return
      await this.capture(entry)
      await this.deps.host.call('kill', { id }).catch(() => {})
      if (entry.quiet) clearTimeout(entry.quiet)
      this.deps.signals?.forget(id)
      this.deps.harnesses?.forget(id)
      entry.dormant = true
      entry.pid = null
      entry.info.exitCode = null
      if (entry.info.agent) entry.info.agent = { ...entry.info.agent, state: 'idle', since: Date.now() }
      this.saveClosed()
    })())
  }

  private async discard(id: string): Promise<void> {
    await this.end(id)
    this.closed.delete(id)
    this.saveClosed()
  }

  /** The computer is shutting down, so what ends from here on was not closed by the user. */
  hold(): void {
    this.leaving = true
    if (this.looking) clearTimeout(this.looking)
  }

  /** Open terminals go on without Hive. Closed ones only leave what they need to come back. */
  dispose(): void {
    this.hold()
    this.saveClosed()
    for (const { entry, timer } of this.closed.values()) {
      if (timer) clearTimeout(timer)
      if (!entry.dormant) void this.deps.host.call('kill', { id: entry.info.id }).catch(() => {})
    }
    this.closed.clear()
  }

  /** Whether pasted text arrives as text. Without it, each line would run as a command or answer a question. */
  private async takesPaste(entry: Live): Promise<boolean> {
    const { id } = entry.info
    // The only thing that tells, also in a host from an older Hive. The window that shows it loses nothing.
    const { data } = await this.deps.host.call('attach', { id })
    if (!entry.attached) await this.deps.host.call('detach', { id })
    return data.includes('\x1b[?2004h')
  }

  /** Puts a message in the box of an open agent and sends it. False when it is there but was not sent, or the agent did not say it got it. */
  async message(id: string, worktreeId: string, text: string): Promise<boolean> {
    const entry = this.find(id)
    const { info } = entry
    if (info.worktreeId !== worktreeId) throw new HiveError('invalid', 'That agent is in another worktree.')
    if (info.agent && entry.dormant) {
      await this.start(entry)
      throw new HiveError('conflict', 'That agent was not running. It is starting now: send it again in a moment.')
    }
    // What runs in a shell can have ended a second ago, and then the text would go to the shell.
    if (!info.agent && (entry.pid === null || info.exitCode !== null || !(await agentIn(entry.pid)))) throw new HiveError('conflict', 'There is no agent in that terminal now.')
    const free = () => !info.agent || info.agent.state === 'idle' || info.agent.state === 'done'
    const check = () => {
      if (!free()) throw new HiveError('conflict', 'That agent is busy or asking something. Wait until it is done.')
    }
    check()
    // Claude Code looks idle while it asks whether to trust the folder, and Enter would answer that.
    if (info.agent && this.deps.signals?.announces(info.agent.id) && !entry.ready) throw new HiveError('conflict', 'That agent has not started yet. See what its terminal says.')
    if (!(await this.takesPaste(entry))) throw new HiveError('conflict', 'That agent cannot take a message now. See what its terminal says.')
    check()
    // Of an agent in a shell Hive does not know the state, so the user sends it.
    const alone = info.agent !== null && !entry.drafting
    await this.deps.host.call('write', { id, data: `\x1b[200~${text.replaceAll('\x1b', '').replaceAll('\n', '\r')}\x1b[201~` })
    entry.drafting = false
    await new Promise((resolve) => setTimeout(resolve, PASTE_MS))
    // Any key since then is the user's, and the box is theirs.
    const untouched = !entry.drafting
    entry.drafting = true
    if (!alone || !untouched || !free() || info.exitCode !== null) return false
    const before = info.agent!.since
    await this.api.write(id, '\r')
    const limit = Date.now() + TAKEN_MS
    while (Date.now() < limit) {
      const { agent } = info
      if (agent && agent.since !== before && agent.state !== 'idle' && agent.state !== 'exited') return true
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    entry.drafting = true
    return false
  }

  /** One that another agent asked for. */
  openCalled = ({ name, accountId, harnessId, ...input }: { worktreeId: string; agentId: AgentId; accountId: string | null; harnessId?: string | undefined; name: string; prompt: string }): Promise<TerminalInfo> =>
    this.create({ ...input, cols: 80, rows: 24, task: true, ...(accountId ? { accountId } : {}), ...(harnessId ? { harnessId } : {}) }, name)

  private rememberTalk({ harnessId, sessionId, info, task }: Live): void {
    const { talks } = this.deps
    if (!talks || !harnessId || !sessionId || task) return
    const talk = { worktreeId: info.worktreeId, sessionId, accountId: info.agent?.accountId ?? null }
    if (JSON.stringify(talks.value[harnessId]) !== JSON.stringify(talk)) talks.set({ ...talks.value, [harnessId]: talk })
  }
  forgetTalk(harnessId: string): void {
    const { [harnessId]: gone, ...rest } = this.deps.talks?.value ?? {}
    if (gone) this.deps.talks!.set(rest)
  }

  /** Goes on with a bot where it was left. Pressed twice, it opens once. */
  openHarness(id: string, worktreeId: string | null): Promise<TerminalInfo> {
    const pending = this.opening.get(id) ?? this.resumeHarness(id, worktreeId).finally(() => this.opening.delete(id))
    this.opening.set(id, pending)
    return pending
  }
  private async resumeHarness(id: string, worktreeId: string | null): Promise<TerminalInfo> {
    const open = [...this.live.values()].filter((entry) => entry.harnessId === id && !entry.task && entry.info.exitCode === null)
    const talk = this.deps.talks?.value[id]
    // The one it last wrote in, and else the newest.
    const found = open.find((entry) => talk && entry.sessionId === talk.sessionId) ?? open.at(-1)
    if (found) return { ...found.info }
    const { agentId } = this.deps.harnesses?.find(id) ?? { agentId: 'claude' as const }
    const size = { agentId, harnessId: id, cols: 80, rows: 24 } as const
    const last = talk && (await this.talkThere(id, talk))
    if (last) return this.create({ ...size, worktreeId: talk.worktreeId, ...(last.accountId ? { accountId: last.accountId } : {}) }, undefined, talk.sessionId)
    if (!worktreeId) throw new HiveError('invalid', 'Select a worktree for it to work in.')
    return this.create({ ...size, worktreeId })
  }
  /** Null when its worktree or its conversation is gone. */
  private async talkThere(id: string, { worktreeId, sessionId, accountId }: Talks[string]): Promise<{ accountId: string | null } | null> {
    const harness = this.deps.harnesses?.find(id)
    try {
      const { projectId } = this.deps.worktree(worktreeId)
      if (harness?.projectId && harness.projectId !== projectId) return null
    } catch {
      return null
    }
    // The account of the bot wins. Without one, that of the conversation while Hive has it.
    const agentId = harness?.agentId ?? 'claude'
    const login = this.deps.accounts?.forAgent(agentId, harness?.accountId ?? accountId) ?? null
    const env = { ...(await this.deps.env), ...this.deps.settings().agents[agentId].env, ...login?.env }
    return (await hasConversation(agentId, sessionId, env)) ? { accountId: login?.id ?? null } : null
  }

  /** One that another agent opened, by its name. The newest, also after it was closed. */
  called(worktreeId: string, name: string): CalledAgent | null {
    const entry = [...this.closed.values()].map((c) => c.entry).concat([...this.live.values()]).findLast(({ info, called }) => called && info.agent && info.worktreeId === worktreeId && info.title === name)
    if (!entry) return null
    const { id } = entry.info.agent!
    return {
      id: this.live.has(entry.info.id) ? entry.info.id : null, agentId: id, state: this.live.has(entry.info.id) ? entry.info.agent!.state : 'exited',
      answer: async () => {
        await this.learnConversation(entry)
        if (!entry.sessionId) return null
        const env = { ...(await this.deps.env), ...this.deps.settings().agents[id].env, ...this.deps.accounts?.forAgent(id, entry.info.agent!.accountId)?.env }
        return lastAnswer(id, entry.sessionId, env)
      }
    }
  }

  /** With a name, another agent opened it. */
  private async create({ worktreeId, cols, rows, agentId, accountId, command, prompt, continueFrom, harnessId, task }: CreateTerminal, name?: string, resume?: string): Promise<TerminalInfo> {
    const before = continueFrom ? this.find(continueFrom) : null
    if (before) await this.learnConversation(before)
    const worktree = this.deps.worktree(worktreeId)
    const kept = harnessId ?? (before?.info.agent?.id === agentId ? before?.harnessId : null)
    const harness = kept ? this.deps.harnesses?.find(kept) : null
    if (kept && !harness) throw new HiveError('not-found', 'That bot no longer exists.')
    if (harness && agentId !== harness.agentId) throw new HiveError('invalid', `${harness.name} works with ${this.deps.agents.nameOf(harness.agentId)}.`)
    if (harness?.projectId && harness.projectId !== worktree.projectId) throw new HiveError('invalid', `${harness.name} is for another project.`)
    const called = name !== undefined || (before?.called ?? false)
    const asked = accountId ?? harness?.accountId ?? null
    const launch = agentId ? await this.deps.agents.launch(agentId, { accountId: asked, called }) : null
    // Otherwise it would spend another account than the one the user picked.
    if (launch && asked && launch.accountId !== asked) throw new HiveError('not-found', accountId ? 'That account is no longer here.' : `The account of ${harness!.name} is no longer here. Choose another one in Bots.`)
    const title = harness?.name ?? launch?.name ?? this.shell(await this.deps.env).name
    const entry = this.add(
      {
        id: `t-${randomUUID()}`, worktreeId, cwd: worktree.path, agentId: agentId ?? null,
        title: name ?? before?.info.title ?? title, renamed: before?.renamed ?? name !== undefined,
        cols: size(cols, 80), rows: size(rows, 24), accountId: launch?.accountId ?? null,
        sessionId: resume ?? (before && before.info.agent?.id === agentId ? before.sessionId : agentId ? await this.newConversation(agentId) : null),
        typed: null, called, ...(kept ? { harnessId: kept } : {}), ...(task || before?.task ? { task: true } : {})
      },
      null
    )
    entry.prompted = !!prompt
    try {
      await this.start(entry, command, prompt, name)
    } catch (error) {
      this.live.delete(entry.info.id)
      throw error
    }
    this.changed(entry)
    this.save()
    return { ...entry.info }
  }

  readonly api: HiveApi['terminals'] = {
    list: async () => [...this.live.values()].map((t) => ({ ...t.info })),
    create: (input) => this.create(input),
    attach: async (id) => {
      const entry = this.find(id)
      if (entry.dormant || entry.starting) await this.start(entry)
      try {
        entry.attached = true
        const { data, seq } = await this.deps.host.call('attach', { id })
        return { info: { ...entry.info }, data, seq }
      } catch (error) {
        // The host was lost: there is no screen left to show, only the exit code.
        if (entry.info.exitCode !== null) return { info: { ...entry.info }, data: '', seq: 0 }
        throw error
      }
    },
    detach: async (id) => {
      const entry = this.find(id)
      entry.attached = false
      if (!entry.dormant && entry.info.exitCode === null) await this.deps.host.call('detach', { id })
    },
    useAccount: async (id) => {
      const entry = this.find(id)
      if (this.moving.has(id)) return
      this.moving.add(id)
      await this.moveAgent(entry).finally(() => this.moving.delete(id))
    },
    write: async (id, data) => {
      const entry = this.find(id)
      if (entry.dormant || entry.info.exitCode !== null) return
      this.noteInput(entry, data)
      this.lookSoon(entry, data)
      await this.deps.host.call('write', { id, data })
    },
    ack: async (id, seq) => {
      const entry = this.find(id)
      if (!entry.dormant && entry.info.exitCode === null) await this.deps.host.call('ack', { id, seq })
    },
    resize: async (id, cols, rows) => {
      const entry = this.find(id)
      entry.info.cols = size(cols, entry.info.cols)
      entry.info.rows = size(rows, entry.info.rows)
      if (!entry.dormant && entry.info.exitCode === null) {
        await this.deps.host.call('resize', { id, cols: entry.info.cols, rows: entry.info.rows })
      }
      this.save()
    },
    rename: async (id, title) => {
      const entry = this.find(id)
      const name = title.trim().slice(0, 200)
      entry.renamed = name !== ''
      if (name) entry.info.title = name
      this.changed(entry)
      this.save()
    },
    clear: async (id) => {
      if (!this.find(id).dormant) await this.deps.host.call('clear', { id })
    },
    close: async (id, options) => {
      const entry = this.find(id)
      if (options?.keep) {
        await entry.starting?.catch(() => {})
        if (!this.live.delete(id)) return
        this.save()
        await this.keep(entry)
        this.deps.emit('terminal.closed', { terminalId: id })
        return
      }
      this.live.delete(id)
      if (entry.quiet) clearTimeout(entry.quiet)
      this.deps.signals?.forget(id)
      this.deps.harnesses?.forget(id)
      this.save()
      await entry.starting?.catch(() => {})
      if (!entry.dormant) {
        // An unknown session is already what we want.
        await this.deps.host.call('kill', { id }).catch(() => {})
      }
      this.deps.emit('terminal.closed', { terminalId: id })
    },
    reopen: async (id) => {
      const closed = this.closed.get(id)
      if (!closed) throw new HiveError('not-found', 'That terminal is gone.')
      this.deps.worktree(closed.entry.info.worktreeId)
      if (closed.timer) clearTimeout(closed.timer)
      await closed.ending
      if (!this.closed.delete(id)) throw new HiveError('not-found', 'That terminal is gone.')
      if (!closed.entry.dormant) Object.assign(closed.entry, { screen: null, folder: null })
      this.saveClosed()
      // The user is looking at it again, so that it finished is no longer news.
      const { agent } = closed.entry.info
      if (agent?.state === 'done') closed.entry.info.agent = { ...agent, state: 'idle', since: Date.now() }
      // One whose process ended starts again when it is shown.
      this.live.set(id, closed.entry)
      this.changed(closed.entry)
      this.save()
      return { ...closed.entry.info }
    }
  }

  private async newConversation(agentId: AgentId): Promise<string | null> {
    return agentId === 'opencode' && (await this.deps.agents.isOpenCode2()) ? newOpenCodeSession() : null
  }
}
