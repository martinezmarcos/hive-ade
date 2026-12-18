import { readdir, readFile, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { HiveError, type AgentActivity, type AgentId, type AgentState, type HiveApi } from '@shared/contract'
import type { Emit } from '../events'
import { Follower } from './follow'
import { tailOf } from './follow'
import { agentUnder, bare, commandsOf, type AgentProcess, type RunningCommand } from './processes'
import { list, newTurn, parse, readClaudeStep, readCodexStep, record, s, textLines, VISIBLE_LINES } from './steps'

const EVERY_MS = 1_000
const MAX_LOG = 1024 * 1024
/** A helper that never said it finished, and has been silent this long, is gone. */
const HELPER_SILENT_MS = 10 * 60_000

export type RunningTerminal = {
  terminalId: string
  worktreeId: string
  title: string
  pid: number
  /** Null for a plain shell, where the user may have typed an agent. */
  agent: { id: AgentId; state: AgentState; since: number } | null
}

type Deps = {
  home: string
  emit: Emit
  terminals: () => RunningTerminal[]
  write: (terminalId: string, data: string) => Promise<void>
  find?: (pid: number) => Promise<AgentProcess | null>
  commands?: (pid: number) => Promise<RunningCommand[]>
  now?: () => number
}

type Helper = { title: string; toolUseId: string; finished: boolean }

/**
 * What every agent is doing, from the conversation it writes to disk. Reads only while a window
 * watches, and never changes how Hive runs a terminal.
 */
export class Activity {
  private readonly followers = new Map<string, Follower>()
  private readonly helpers = new Map<string, Helper>()
  private readonly since = new Map<string, { state: AgentState; at: number }>()
  /** Which file each activity comes from. */
  private files = new Map<string, string>()
  /** Where each running step prints. */
  private outputs = new Map<string, string>()
  private current: AgentActivity[] = []
  private timer: NodeJS.Timeout | null = null
  private watching = false
  private reading: Promise<AgentActivity[]> | null = null

  constructor(private readonly deps: Deps) {}

  private now = (): number => (this.deps.now ?? Date.now)()

  private async follow(path: string, agent: 'claude' | 'codex'): Promise<Follower> {
    const known = this.followers.get(path) ?? new Follower(path, agent === 'claude' ? readClaudeStep : readCodexStep)
    this.followers.set(path, known)
    await known.update()
    return known
  }

  /** When it entered the state it is in, for agents Hive did not start. */
  private entered(id: string, state: AgentState, at = this.now()): number {
    const known = this.since.get(id)
    if (known?.state === state) return known.at
    this.since.set(id, { state, at })
    return at
  }

  private refresh(): Promise<AgentActivity[]> {
    return (this.reading ??= this.read().finally(() => (this.reading = null)))
  }

  private async read(): Promise<AgentActivity[]> {
    const files = new Map<string, string>()
    const groups = await Promise.all(this.deps.terminals().map((terminal) => this.readTerminal(terminal, files).catch((error: unknown) => {
      console.error('[hive] could not read what an agent is doing', error)
      return []
    })))
    this.files = files
    const used = new Set(files.values())
    for (const path of this.followers.keys()) if (!used.has(path)) this.followers.delete(path)
    const next = groups.flat()
    for (const id of this.since.keys()) if (!next.some((activity) => activity.id === id)) this.since.delete(id)
    const changed = JSON.stringify(next) !== JSON.stringify(this.current)
    this.current = next
    if (changed && this.watching) this.deps.emit('activity.changed', next)
    return next
  }

  private async readTerminal(terminal: RunningTerminal, files: Map<string, string>): Promise<AgentActivity[]> {
    const process = await (this.deps.find ?? agentUnder)(terminal.pid)
    const agent = process?.agent ?? terminal.agent?.id
    if (!agent) return []
    if (process?.agent === 'claude') return this.readClaude(terminal, process, files)
    if (process?.agent === 'codex') return this.readCodex(terminal, process, files)
    const state = terminal.agent?.state ?? 'idle'
    return [this.build(terminal, agent, { state, since: terminal.agent?.since ?? this.entered(terminal.terminalId, state) })]
  }

  private build(terminal: RunningTerminal, agent: AgentId, rest: Partial<AgentActivity> & Pick<AgentActivity, 'state' | 'since'>): AgentActivity {
    return {
      id: terminal.terminalId, terminalId: terminal.terminalId, worktreeId: terminal.worktreeId, parentId: null, agent,
      title: terminal.title, steps: [], next: [], question: null, failure: null, ...rest
    }
  }

  private async readClaude(terminal: RunningTerminal, process: AgentProcess, files: Map<string, string>): Promise<AgentActivity[]> {
    const root = process.env['CLAUDE_CONFIG_DIR'] || join(this.deps.home, '.claude')
    const session = parse(await readFile(join(root, 'sessions', `${process.pid}.json`), 'utf8').catch(() => ''))
    const id = s(session.sessionId)
    const path = id && /^[\w-]+$/.test(id) ? join(root, 'projects', s(session.cwd).replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`) : null
    const turn = path ? (await this.follow(path, 'claude')).turn : newTurn()
    if (path) files.set(terminal.terminalId, path)
    const busy = session.status === 'busy'
    const guessed: AgentState = turn.question || session.status === 'waiting' ? 'needs-input' : busy ? 'working' : turn.steps.length ? 'done' : 'idle'
    // What Hive's own hooks said wins, but they do not know about a question that is already open after a restart.
    const state = terminal.agent && !turn.question ? terminal.agent.state : guessed
    const said = typeof session.statusUpdatedAt === 'number' ? session.statusUpdatedAt : undefined
    const main = this.build(terminal, 'claude', {
      title: terminal.agent ? terminal.title : s(session.name) || terminal.title,
      state, since: terminal.agent?.state === state ? terminal.agent.since : this.entered(terminal.terminalId, state, said),
      steps: turn.steps, next: turn.next, question: turn.question, failure: busy ? null : turn.failure
    })
    return this.withOutput(process.pid, [main, ...(path ? await this.readClaudeHelpers(terminal, main, path.replace(/\.jsonl$/, ''), files) : [])])
  }

  /** Puts what a running command printed so far in its step. */
  private async withOutput(pid: number, activities: AgentActivity[]): Promise<AgentActivity[]> {
    const runs = (step: AgentActivity['steps'][number]) => step.status === 'working' && step.lines[0]?.text.startsWith('$ ')
    for (const { id } of activities) for (const key of this.outputs.keys()) if (key.startsWith(`${id}:`)) this.outputs.delete(key)
    if (!activities.some((activity) => activity.steps.some(runs))) return activities
    const commands = await (this.deps.commands ?? commandsOf)(pid)
    return Promise.all(activities.map(async (activity) => ({
      ...activity,
      steps: await Promise.all(activity.steps.map(async (step) => {
        if (!runs(step)) return step
        const text = bare(step.lines.map((line) => line.text).join(''))
        // Two equal commands at once cannot be told apart, so neither is guessed.
        const matches = text ? commands.filter((command) => command.text.includes(text)) : []
        if (matches.length !== 1) return step
        const { output } = matches[0]!
        this.outputs.set(`${activity.id}:${step.id}`, output)
        const tail = await tailOf(output)
        const lines = textLines(tail.text)
        return lines.length ? { ...step, lines: lines.slice(-VISIBLE_LINES), more: tail.cut || lines.length > VISIBLE_LINES } : step
      }))
    })))
  }

  private async readClaudeHelpers(terminal: RunningTerminal, parent: AgentActivity, folder: string, files: Map<string, string>): Promise<AgentActivity[]> {
    const dir = join(folder, 'subagents')
    const found: AgentActivity[] = []
    for (const name of (await readdir(dir).catch(() => [])).filter((file) => /^agent-[\w-]+\.jsonl$/.test(file)).sort()) {
      const path = join(dir, name)
      let helper = this.helpers.get(path)
      if (!helper?.finished) {
        const meta = parse(await readFile(path.replace(/\.jsonl$/, '.meta.json'), 'utf8').catch(() => ''))
        helper = { title: s(meta.description) || s(meta.agentType) || 'Subagent', toolUseId: s(meta.toolUseId), finished: meta.finished === true }
        this.helpers.set(path, helper)
      }
      const call = parent.steps.find((step) => step.id === helper.toolUseId)
      // Those of earlier turns stay on disk for as long as the conversation does.
      if (!call && helper.finished) continue
      const written = (await stat(path).catch(() => null))?.mtimeMs ?? 0
      const silent = this.now() - written > HELPER_SILENT_MS
      if (!call && silent) continue
      const { turn } = await this.follow(path, 'claude')
      const id = `${terminal.terminalId}/${basename(name, '.jsonl')}`
      const state: AgentState = helper.finished || silent || (call && call.status !== 'working' && call.status !== 'done') ? 'done' : 'working'
      files.set(id, path)
      found.push(this.build(terminal, 'claude', {
        id, parentId: parent.id, title: helper.title, state, since: this.entered(id, state, written || undefined),
        steps: turn.steps, next: turn.next, failure: call?.status === 'failed' ? call.lines.at(-1)?.text ?? 'It failed.' : turn.failure
      }))
    }
    return found
  }

  private async readCodex(terminal: RunningTerminal, process: AgentProcess, files: Map<string, string>): Promise<AgentActivity[]> {
    const open = await Promise.all(process.files.map(async (path) => {
      const meta = await metaOf(path)
      const spawn = record(record(record(meta.source).subagent).thread_spawn)
      return { path, thread: s(meta.id), helper: !!record(meta.source).subagent, parent: s(spawn.parent_thread_id), name: s(spawn.agent_nickname) || s(spawn.agent_path).split('/').at(-1) || 'Subagent' }
    }))
    const main = open.filter((file) => !file.helper).at(-1)
    const turn = main ? (await this.follow(main.path, 'codex')).turn : newTurn()
    if (main) files.set(terminal.terminalId, main.path)
    const guessed: AgentState = turn.active ? 'working' : turn.steps.length ? 'done' : 'idle'
    const state = terminal.agent?.state ?? guessed
    const activities = [this.build(terminal, 'codex', {
      state, since: terminal.agent?.since ?? this.entered(terminal.terminalId, state), steps: turn.steps, next: turn.next, failure: turn.failure
    })]
    const ids = new Map([[main?.thread ?? '', terminal.terminalId], ...open.filter((file) => file.helper).map((file) => [file.thread, `${terminal.terminalId}/${file.thread}`] as const)])
    for (const file of open.filter((f) => f.helper)) {
      const { turn: own } = await this.follow(file.path, 'codex')
      const id = ids.get(file.thread)!
      const helperState: AgentState = own.active ? 'working' : 'done'
      files.set(id, file.path)
      activities.push(this.build(terminal, 'codex', {
        id, parentId: ids.get(file.parent) ?? terminal.terminalId, title: file.name, state: helperState, since: this.entered(id, helperState), steps: own.steps, failure: own.failure
      }))
    }
    return activities
  }

  private loop(): void {
    this.timer = setTimeout(() => void this.refresh().finally(() => { if (this.watching) this.loop() }), EVERY_MS)
  }

  private find(id: string): AgentActivity {
    const activity = this.current.find((a) => a.id === id)
    if (!activity) throw new HiveError('not-found', 'That agent is gone.')
    return activity
  }

  readonly api: HiveApi['activity'] = {
    watch: async () => {
      const first = await this.refresh()
      if (!this.watching) {
        this.watching = true
        this.loop()
      }
      return first
    },
    unwatch: async () => this.dispose(),
    log: async (activityId, stepId) => {
      const path = this.files.get(activityId)
      const turn = path && (await this.followers.get(path)?.full())
      const step = turn && turn.steps.find((known) => known.id === stepId)
      if (!step) throw new HiveError('not-found', 'That step is gone.')
      const output = step.status === 'working' && this.outputs.get(`${activityId}:${stepId}`)
      return output ? [...step.lines, ...textLines((await tailOf(output, MAX_LOG)).text)] : step.lines
    },
    answer: async (activityId, questionId, option) => {
      await this.reading
      await this.refresh()
      const { question, terminalId } = this.find(activityId)
      // A key sent after the question closed would be typed into the prompt.
      if (question?.id !== questionId || !question.answerable || !Number.isInteger(option) || !list(question.options)[option]) {
        throw new HiveError('invalid', 'That question is no longer open.')
      }
      await this.deps.write(terminalId, String(option + 1))
    }
  }

  dispose(): void {
    this.watching = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}

const heads = new Map<string, Record<string, unknown>>()
/** A Codex file starts with what it is. That line can be long, because it carries the instructions. */
async function metaOf(path: string): Promise<Record<string, unknown>> {
  const known = heads.get(path)
  if (known !== undefined) return known
  const input = createReadStream(path)
  for await (const line of createInterface({ input })) {
    input.destroy()
    const { id, source } = record(parse(line).payload)
    heads.set(path, { id, source })
    return { id, source }
  }
  return {}
}
