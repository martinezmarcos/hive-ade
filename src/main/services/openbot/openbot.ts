import { randomUUID } from 'node:crypto'
import { readdir, readFile, readlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { HiveError, type AgentId, type AgentStep, type HiveApi, type OpenBotAgent, type OpenBotAgentState, type OpenBotRequest, type OpenBotRoutine, type OpenBotState, type Settings } from '@shared/contract'
import type { Emit } from '../events'
import type { JsonFile } from '../json-file'
import { Follower } from '../activity/follow'
import { readClaudeStep, readCodexStep, textLines, VISIBLE_LINES } from '../activity/steps'
import { readChannel, readChat, readDelivery } from './chat'
import { readOpenBot, type Bot, type BotData, type BotTurn } from './database'
import { LocalScripts } from './scripts'

const WATCHING_MS = 1_500
/** Only for notifications. */
const QUIET_MS = 5_000
const STEPS_FOR_MS = 86_400_000
const MAX_STEPS = 30
const AGENTS: AgentId[] = ['claude', 'codex', 'opencode', 'antigravity']

const readSchema = z.record(z.string(), z.number()).catch({})
/** How far each chat was read in Hive, by its thread. A new chat of the same agent begins again. */
export type OpenBotRead = z.infer<typeof readSchema>
export const parseOpenBotRead = (raw: unknown): OpenBotRead => readSchema.parse(raw)

export type BotNotice = { agentId: string; routineId: string | null; title: string; body: string; silent: boolean }
type Deps = {
  /** Where OpenBot keeps its data. */
  folder: string
  home: string
  emit: Emit
  read: Pick<JsonFile<OpenBotRead>, 'value' | 'set'>
  settings: () => Settings
  focused: () => boolean
  show: (notice: BotNotice) => void
  launch: () => Promise<void>
  running?: () => Promise<boolean>
  now?: () => number
  everyMs?: number
}

/** OpenBot is an Electron app, which leaves a link that names its process. A crash leaves the link behind. */
async function isRunning(folder: string): Promise<boolean> {
  if (process.platform === 'win32') {
    // There it is a file that only exists while the app runs.
    return stat(join(folder, 'lockfile')).then(() => true, () => false)
  }
  const pid = Number((await readlink(join(folder, 'SingletonLock')).catch(() => '')).split('-').at(-1))
  if (!pid) return false
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  // After a restart of the computer another program may have that number.
  const name = process.platform === 'linux' ? await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '') : 'openbot'
  return /openbot/i.test(name)
}

const stateOf = (turn: BotTurn | null, running: boolean): OpenBotAgentState => {
  if (!turn) return 'idle'
  if (turn.status === 'completed') return 'done'
  if (turn.status === 'failed') return 'failed'
  // What was going on when OpenBot closed is not going on any more.
  if (turn.status === 'interrupted' || !running) return 'stopped'
  return turn.waiting ? 'needs-input' : 'working'
}

const RUNNING = ['queued', 'running', 'needs-attention']

function unreadable(error: unknown): never {
  if (/locked|busy/i.test(String(error))) throw new HiveError('conflict', 'OpenBot is busy. Try again in a moment.')
  console.error('[hive] could not read a chat of OpenBot', error)
  throw new HiveError('internal', "Hive can't read the chats of this version of OpenBot.")
}

function checkLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new HiveError('invalid', 'Ask for 1 to 500 messages.')
}

const ABSENT: OpenBotState = { status: 'absent', agents: [], routines: [], channels: [], threads: [] }

/** What the agents and routines of OpenBot are doing, read from its files. It never writes there: what the user sends goes through its API. */
export class OpenBot {
  private state = ABSENT
  private data: BotData | null = null
  private readAt = ''
  private broken = false
  private watching = false
  private started = false
  private timer: NodeJS.Timeout | null = null
  private reading: Promise<OpenBotState> | null = null
  private readonly followers = new Map<string, Follower>()
  private readonly sessions = new Map<string, string | null>()
  private readonly since = new Map<string, { key: string; at: number }>()
  /** The last news of each agent and routine. Null until the first read, which is not news. */
  private known: Map<string, string> | null = null

  private readonly scripts: LocalScripts
  private readonly path: string

  constructor(private readonly deps: Deps) {
    this.scripts = new LocalScripts(deps.folder)
    this.path = join(deps.folder, 'openbot.db')
  }

  private now = (): number => (this.deps.now ?? Date.now)()

  start(): void {
    this.started = true
    this.loop()
  }

  dispose(): void {
    this.started = false
    this.watching = false
    if (this.timer) clearTimeout(this.timer)
  }

  private loop(): void {
    if (this.timer) clearTimeout(this.timer)
    if (!this.started) return
    this.timer = setTimeout(() => void this.refresh().catch(() => {}).finally(() => this.loop()), this.deps.everyMs ?? (this.watching ? WATCHING_MS : QUIET_MS))
    this.timer.unref()
  }

  private refresh(): Promise<OpenBotState> {
    return (this.reading ??= this.read().finally(() => (this.reading = null)))
  }

  private async read(): Promise<OpenBotState> {
    const { path } = this
    const stamps = await Promise.all([path, `${path}-wal`].map((file) => stat(file).then((f) => `${f.mtimeMs}:${f.size}`, () => '')))
    if (!stamps[0]) return this.set(ABSENT)
    const running = await (this.deps.running ?? (() => isRunning(this.deps.folder)))()
    const stamp = stamps.join(' ')
    if (stamp !== this.readAt) {
      try {
        this.data = await readOpenBot(path, this.now())
        this.broken = false
      } catch (error) {
        // Busy for a moment while OpenBot writes: the next read tries again. What was known stays.
        if (/locked|busy/i.test(String(error))) return this.state
        if (!this.broken) console.error('[hive] could not read OpenBot', error)
        this.broken = true
        this.data = null
      }
      this.readAt = stamp
    }
    if (this.broken) return this.set({ status: 'unreadable', agents: [], routines: [], channels: [], threads: [] })
    if (!this.data) return this.set(ABSENT)
    const { routines, threads } = this.data
    const asks = running ? await this.asks(this.data.bots) : new Map<string, OpenBotRequest[] | null>()
    const bots = this.data.bots.map((bot) => this.withAsks(bot, asks.get(bot.id) ?? null))
    this.tell(bots, running)
    const agents = await Promise.all(bots.map((bot) => this.agent(bot, running, asks.get(bot.id))))
    // What was going on when OpenBot closed is not going on any more.
    const channels = this.data.channels.map((channel) => ({
      ...channel, unread: this.unread(channel.id, channel.unread), working: running ? channel.working : [],
      tasks: running ? channel.tasks : channel.tasks.map((task) => (task.state === 'working' ? { ...task, state: 'paused' as const } : task))
    }))
    return this.set({ status: running ? 'running' : 'closed', agents, routines, channels,
      threads: running ? threads : threads.map((thread) => (thread.state === 'working' ? { ...thread, state: 'stopped' } : thread)) })
  }

  private set(next: OpenBotState): OpenBotState {
    const changed = JSON.stringify(next) !== JSON.stringify(this.state)
    this.state = next
    if (changed && this.watching) this.deps.emit('openbot.changed', next)
    return next
  }

  /** What each agent that can be reached waits for. Null when it did not say. */
  private async asks(bots: Bot[]): Promise<Map<string, OpenBotRequest[] | null>> {
    const on = await this.scripts.agents()
    const known = bots.filter((bot) => on.has(bot.id))
    return new Map(await Promise.all(known.map(async ({ id }) => [id, await this.scripts.pending(id).catch(() => null)] as const)))
  }

  /** The database does not tell about approvals, nor about a choice left open by a turn that ended. */
  private withAsks(bot: Bot, requests: OpenBotRequest[] | null): Bot {
    if (!requests || !bot.turn) return bot
    const [first] = requests
    // It knows of an answer before the database does.
    if (!first) return bot.turn.waiting ? { ...bot, turn: { ...bot.turn, waiting: false, question: null } } : bot
    const question = first.kind === 'question' ? first.questions[0]!.text : first.kind === 'approval' ? (first.reason ?? first.command ?? 'It wants your approval.') : bot.turn.question
    return { ...bot, turn: { ...bot.turn, status: 'running', waiting: true, question } }
  }

  private pending(agentId: string, requestId: string): OpenBotRequest {
    const request = this.state.agents.find((agent) => agent.id === agentId)?.requests.find((known) => known.id === requestId)
    if (!request) throw new HiveError('conflict', 'That is no longer pending in OpenBot.')
    return request
  }

  private mustKnow(agentId: string): void {
    if (!this.state.agents.some((agent) => agent.id === agentId)) throw new HiveError('not-found', 'That agent is gone.')
  }

  private routine(agentId: string, routineId: string): OpenBotRoutine {
    const routine = this.state.routines.find((known) => known.id === routineId && known.agentId === agentId)
    if (!routine) throw new HiveError('not-found', 'That routine is gone from OpenBot.')
    return routine
  }

  /** Whatever the answer was, what is on screen may have changed. */
  private async then<T>(done: Promise<T>): Promise<T> {
    try {
      return await done
    } finally {
      await this.reading?.catch(() => {})
      await this.refresh().catch(() => {})
    }
  }

  private async agent(bot: Bot, running: boolean, requests?: OpenBotRequest[] | null): Promise<OpenBotAgent> {
    const { turn } = bot
    const state = stateOf(turn, running)
    const read = this.watching ? await this.steps(bot, state) : { steps: [], next: [] }
    return {
      id: bot.id, name: bot.name, role: bot.role, avatar: bot.avatar, agent: AGENTS.find((id) => id === bot.provider) ?? null, provider: bot.provider, model: bot.model, effort: bot.effort,
      state, since: this.entered(bot, state), task: turn?.task ?? '', routineId: turn?.routineId ?? null, ...read,
      reachable: requests !== undefined, requests: requests ?? [],
      question: state === 'needs-input' ? turn!.question : null, failure: state === 'failed' ? turn!.error : null,
      chatVersion: bot.chatVersion, unread: this.unread(bot.threadId, bot.unread)
    }
  }

  /** What was read in Hive counts too. */
  private unread(chat: string, places: number[]): number {
    return places.filter((at) => at > (this.deps.read.value[chat] ?? -1)).length
  }

  private entered({ id, turn }: Bot, state: OpenBotAgentState): number {
    if (!turn) return 0
    if (state !== 'needs-input') return turn.endedAt ?? turn.startedAt
    const key = `${turn.id}:${turn.question}`
    const known = this.since.get(id)
    if (known?.key === key) return known.at
    const at = this.now()
    this.since.set(id, { key, at })
    return at
  }

  private async steps({ workspace, turn }: Bot, state: OpenBotAgentState): Promise<{ steps: AgentStep[]; next: string[] }> {
    if (!turn || this.now() - (turn.endedAt ?? this.now()) > STEPS_FOR_MS) return { steps: [], next: [] }
    const going = state === 'working' || state === 'needs-input'
    const follower = await this.follower(workspace, turn)
    if (follower) {
      await follower.update()
      const steps = follower.turn.steps.filter((step) => step.startedAt >= turn.startedAt - 1_000)
      if (steps.length) return {
        // A conversation that was cut never says how its last step ended.
        steps: going ? steps : steps.map((step) => (step.status === 'working' ? { ...step, status: 'stopped', endedAt: turn.endedAt } : step)),
        next: going ? follower.turn.next : []
      }
    }
    const notes = turn.notes.slice(-MAX_STEPS)
    return {
      next: [],
      steps: notes.map((note, i) => {
        const last = going && i === notes.length - 1
        // The title is its first line already, unless that was too long to show whole.
        const text = note.text.trim()
        const lines = text === note.title ? [] : textLines(text.startsWith(`${note.title}\n`) ? text.slice(note.title.length + 1) : text)
        return {
          id: note.id, title: note.title, status: last && !note.endedAt ? 'working' : 'done', startedAt: note.startedAt,
          endedAt: note.endedAt ?? (last ? null : (notes[i + 1]?.startedAt ?? turn.endedAt)), lines: lines.slice(-VISIBLE_LINES), more: lines.length > VISIBLE_LINES
        }
      })
    }
  }

  private async follower(workspace: string, { session }: BotTurn): Promise<Follower | null> {
    if (!session || !/^[\w-]+$/.test(session.id) || (session.provider !== 'claude' && session.provider !== 'codex')) return null
    let path = this.sessions.get(session.id)
    if (!path) {
      path = session.provider === 'claude'
        ? join(this.deps.home, '.claude', 'projects', workspace.replace(/[^a-zA-Z0-9]/g, '-'), `${session.id}.jsonl`)
        : await this.rollout(session.id)
      if (!path || !(await stat(path).catch(() => null))) return null
      this.sessions.set(session.id, path)
    }
    const known = this.followers.get(path) ?? new Follower(path, session.provider === 'claude' ? readClaudeStep : readCodexStep)
    this.followers.set(path, known)
    return known
  }

  /** Codex files them by the day the conversation began, which may be long ago. */
  private async rollout(id: string): Promise<string | null> {
    const root = join(this.deps.home, '.codex', 'sessions')
    const name = (await readdir(root, { recursive: true }).catch(() => [])).find((file) => file.endsWith(`-${id}.jsonl`))
    return name ? join(root, name) : null
  }

  private tell(bots: Bot[], running: boolean): void {
    const news = new Map<string, string>()
    const before = this.known
    const say = (key: string, value: string, notice: () => Omit<BotNotice, 'silent'> | null, asks: boolean) => {
      news.set(key, value)
      if (!before || before.get(key) === value) return
      const { enabled, openbot, agentDone, agentNeedsInput, onlyWhenUnfocused, sound } = this.deps.settings().notifications
      if (!enabled || !openbot || !(asks ? agentNeedsInput : agentDone) || (onlyWhenUnfocused && this.deps.focused())) return
      const shown = notice()
      if (shown) this.deps.show({ ...shown, silent: !sound })
    }
    for (const { id, name, notifications, turn } of bots) {
      // A run of a routine is told once, with the name of the routine.
      if (!turn || turn.routineId) continue
      const state = stateOf(turn, running)
      const title = { 'needs-input': `${name} needs you`, done: `${name} is done`, failed: `${name} failed` }[state as string]
      say(id, `${turn.id}:${state}:${state === 'needs-input' ? turn.question : ''}`, () =>
        title && notifications ? { agentId: id, routineId: null, title, body: ['OpenBot', turn.question ?? turn.error ?? turn.task].filter(Boolean).join(' · ') } : null, state === 'needs-input')
    }
    for (const { id, name, agentId, agentName, lastRun } of this.data?.routines ?? []) {
      if (!lastRun) continue
      const muted = bots.find((bot) => bot.id === agentId)?.notifications === false
      const title = { 'needs-attention': `${name} needs you`, succeeded: `${name} is done`, failed: `${name} failed` }[lastRun.status as string]
      say(`routine:${id}`, `${lastRun.startedAt}:${lastRun.status}`, () =>
        title && !muted ? { agentId, routineId: id, title, body: ['OpenBot', agentName, lastRun.error].filter(Boolean).join(' · ') } : null, lastRun.status === 'needs-attention')
    }
    this.known = news
  }

  readonly api: HiveApi['openbot'] = {
    watch: async () => {
      this.watching = true
      // One already under way may have begun without the steps.
      await this.reading?.catch(() => {})
      const state = await this.refresh()
      this.loop()
      return state
    },
    unwatch: async () => {
      this.watching = false
      this.followers.clear()
      this.loop()
    },
    log: async (agentId, stepId) => {
      const bot = this.data?.bots.find((known) => known.id === agentId)
      const follower = bot?.turn && (await this.follower(bot.workspace, bot.turn))
      const step = follower && (await follower.full()).steps.find((known) => known.id === stepId)
      if (step) return step.lines
      const note = bot?.turn?.notes.find((known) => known.id === stepId)
      if (!note) throw new HiveError('not-found', 'That step is gone.')
      return textLines(note.text)
    },
    chat: async (agentId, limit) => {
      checkLimit(limit)
      const chat = await readChat(this.path, agentId, limit).catch(unreadable)
      if (!chat) throw new HiveError('not-found', 'That agent is gone.')
      return chat
    },
    channel: async (channelId, limit) => {
      checkLimit(limit)
      const chat = await readChannel(this.path, String(channelId), limit).catch(unreadable)
      if (!chat) throw new HiveError('not-found', 'That channel is gone.')
      return chat
    },
    thread: async (threadId, limit) => {
      checkLimit(limit)
      const thread = this.data?.threads.find((known) => known.id === threadId)
      const chat = thread && (await readChat(this.path, thread.agentId, limit, thread.id).catch(unreadable))
      if (!chat) throw new HiveError('not-found', 'That thread is gone.')
      return chat
    },
    models: async () => this.data?.models ?? [],
    setModel: async (agentId, choice) => {
      const { provider, model, effort } = choice ?? {}
      const named = (value: unknown) => typeof value === 'string' && !!value.trim() && value.length <= 200
      if (!named(provider) || !named(model) || (effort !== null && !named(effort))) throw new HiveError('invalid', 'Choose a model.')
      this.mustKnow(agentId)
      await this.then(this.scripts.setModel(agentId, { provider: provider.trim(), model: model.trim(), effort: effort?.trim() ?? null }))
    },
    newChat: async (agentId) => {
      this.mustKnow(agentId)
      await this.then(this.scripts.newChat(agentId))
    },
    markRead: async (id, readMark) => {
      if (!Number.isInteger(readMark) || readMark < 0) throw new HiveError('invalid', 'That is not a place in the chat.')
      const chat = this.data?.bots.find((bot) => bot.id === id)?.threadId ?? this.data?.channels.find((channel) => channel.id === id)?.id
      if (!chat) throw new HiveError('not-found', 'That chat is gone.')
      const { read } = this.deps
      if ((read.value[chat] ?? -1) >= readMark) return
      const kept = new Set([...this.data!.bots.map((bot) => bot.threadId), ...this.data!.channels.map((channel) => channel.id)])
      read.set({ ...Object.fromEntries(Object.entries(read.value).filter(([known]) => kept.has(known))), [chat]: readMark })
      await this.then(Promise.resolve())
    },
    open: () => this.deps.launch(),
    answer: async (agentId, requestId, answers) => {
      const request = this.pending(agentId, requestId)
      if (request.kind !== 'question') throw new HiveError('invalid', 'That has to be answered in OpenBot.')
      const given = Object.fromEntries(request.questions.map(({ id, multiple, options }) => {
        const values = (Array.isArray(answers?.[id]) ? answers[id] : []).filter((value) => typeof value === 'string' && value.trim())
        if (!values.length || (options && !multiple && values.length > 1)) throw new HiveError('invalid', 'Every question needs an answer.')
        return [id, values]
      }))
      await this.then(this.scripts.answer(agentId, requestId, given))
    },
    decide: async (agentId, requestId, decision) => {
      if (decision !== 'accept' && decision !== 'decline') throw new HiveError('invalid', 'Accept or decline.')
      if (this.pending(agentId, requestId).kind !== 'approval') throw new HiveError('invalid', 'That has to be answered in OpenBot.')
      await this.then(this.scripts.decide(agentId, requestId, decision))
    },
    send: async (agentId, text) => {
      if (typeof text !== 'string' || !text.trim()) throw new HiveError('invalid', 'Write a message first.')
      this.mustKnow(agentId)
      return this.then(this.scripts.send(agentId, text.trim(), randomUUID()))
    },
    delivery: async (agentId, deliveryId) => {
      const delivery = await readDelivery(this.path, String(agentId), String(deliveryId)).catch(unreadable)
      if (!delivery) throw new HiveError('not-found', 'OpenBot does not have that message.')
      return delivery
    },
    runRoutine: async (agentId, routineId) => {
      const { lastRun } = this.routine(agentId, routineId)
      // OpenBot would put another one in the queue.
      if (lastRun && RUNNING.includes(lastRun.status)) throw new HiveError('conflict', 'That routine is already running.')
      await this.then(this.scripts.runRoutine(agentId, routineId))
    },
    setRoutineActive: async (agentId, routineId, active) => {
      if (typeof active !== 'boolean') throw new HiveError('invalid', 'Pause it or turn it on.')
      this.routine(agentId, routineId)
      await this.then(this.scripts.setRoutineActive(agentId, routineId, active))
    }
  }
}
