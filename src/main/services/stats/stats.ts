import { open, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as yieldToLoop } from 'node:timers/promises'
import { z } from 'zod'
import type { ActivityRow, AgentId, AgentState, HiveApi, Project, SpendRow, SpendSession, StatsState, TerminalInfo } from '@shared/contract'
import type { Emit } from '../events'
import type { JsonFile } from '../json-file'
import { readOpenCode, openCodeDatabase } from './opencode'
import { newReaderState, readClaudeLine, readCodexLine, type Found, type Provider, type ReaderState, type Worked } from './logs'
import { costOf, findPrice, type Prices } from './prices'

const EMIT_EVERY_MS = 2_000
/** Claude Code deletes logs after 30 days by default, so a reply cannot come back after this. */
const KEEP_KEYS_DAYS = 45
const CHUNK = 1 << 20
/** Their logs tell what they did wherever they ran. Hive watches the others in its own terminals. */
const MEASURED: AgentId[] = ['claude', 'codex', 'opencode']

const counts = {
  input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number(), cacheWrite1h: z.number(), messages: z.number(),
  reportedCost: z.number().catch(0)
}
const rowSchema = z.object(counts)
const sessionSchema = z.object({ folder: z.string(), branch: z.string().nullable(), start: z.number(), end: z.number(), helper: z.boolean().catch(false) })
const activitySchema = z.object({ agentsStarted: z.number(), workMs: z.number() })
const prSchema = z.object({ at: z.number(), folder: z.string(), provider: z.enum(['claude', 'codex', 'opencode']), session: z.string().catch('') })
const loose = <T extends z.ZodType>(item: T) =>
  z.record(z.string(), z.unknown()).catch({}).transform((all) => {
    const kept: Record<string, z.infer<T>> = {}
    for (const [key, value] of Object.entries(all)) {
      const parsed = item.safeParse(value)
      if (parsed.success) kept[key] = parsed.data
    }
    return kept
  })

const statsSchema = z.object({
  /** `day|provider|model|session`. */
  rows: loose(rowSchema),
  /** `provider:session`. */
  sessions: loose(sessionSchema),
  /** `day|provider:session` to the time worked. */
  work: loose(z.number()),
  /** False until `work` covers the logs that were read before Hive timed them. */
  timed: z.boolean().catch(false),
  /** `day|projectId|agentId|accountId`, for agents without logs. */
  activity: loose(activitySchema),
  /** By URL. */
  pullRequests: loose(prSchema),
  /** `provider:session` to the account Hive ran it under. */
  owners: loose(z.string().nullable())
})
export type StoredStats = z.infer<typeof statsSchema>
export const parseStats = (raw: unknown): StoredStats => statsSchema.parse(raw && typeof raw === 'object' ? raw : {})

const readerSchema = z.object({
  session: z.string(), model: z.string(), folder: z.string(), branch: z.string().nullable(),
  total: z.object({ input: z.number(), cached: z.number(), write: z.number(), output: z.number() }).nullable(),
  pending: z.array(z.string()),
  // Missing from files read by 0.1.7. Failing here would count those files again.
  lastAt: z.number().catch(0), workMs: z.number().catch(0), lastKey: z.string().catch(''),
  helperFile: z.boolean().catch(false), helperSession: z.boolean().catch(false)
})
const scanSchema = z.object({
  files: loose(z.object({ size: z.number(), offset: z.number(), reader: readerSchema })),
  /** Replies already counted, with the day number they were seen. */
  seen: loose(z.number()),
  /** For a database, the last change read. */
  cursors: loose(z.number())
})
export type ScanState = z.infer<typeof scanSchema>
export const parseScan = (raw: unknown): ScanState => scanSchema.parse(raw && typeof raw === 'object' ? raw : {})

const addWork = (work: Record<string, number>, { provider, session, at, ms }: Worked): void => {
  const key = `${dayOf(at)}|${provider}:${session}`
  work[key] = (work[key] ?? 0) + ms
}

type Log = { path: string; provider: Provider }

/** Local date, so a day ends at the user's midnight. */
export const dayOf = (at: number): string => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The project whose folder holds `folder`, the deepest when they nest. */
export function projectAt(projects: Project[], folder: string): string | null {
  let best: { id: string; length: number } | null = null
  for (const project of projects)
    for (const path of [project.path, ...project.worktrees.map((w) => w.path)]) {
      // Either separator: Windows paths may come with either, and tests run everywhere.
      const inside = folder === path || (folder.startsWith(path) && (/[\\/]$/.test(path) || /[\\/]/.test(folder.charAt(path.length))))
      if (inside && (!best || path.length > best.length)) best = { id: project.id, length: path.length }
    }
  return best?.id ?? null
}

/** Where each CLI writes its logs: its own folder, the one a variable names, and each login Hive added. */
export function logFolders(home: string, env: NodeJS.ProcessEnv, accountsDir: string): { path: string; provider: Provider }[] {
  const claude = [join(home, '.claude'), join(home, '.config', 'claude'), ...(env.CLAUDE_CONFIG_DIR ?? '').split(',').filter(Boolean)]
  const codex = [join(home, '.codex'), ...(env.CODEX_HOME ? [env.CODEX_HOME] : [])]
  return [
    ...claude.map((dir) => ({ path: join(dir, 'projects'), provider: 'claude' as const })),
    ...codex.flatMap((dir) => ['sessions', 'archived_sessions'].map((name) => ({ path: join(dir, name), provider: 'codex' as const }))),
    // A login Hive added shares the user's folders through links, which realpath folds into the ones above.
    { path: accountsDir, provider: 'claude' as const },
    { path: accountsDir, provider: 'codex' as const }
  ]
}

async function walk(dir: string, depth: number, out: string[]): Promise<void> {
  if (depth < 0) return
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.name.endsWith('.jsonl') && !entry.isDirectory()) out.push(path)
    else if (entry.isDirectory() || entry.isSymbolicLink()) await walk(path, depth - 1, out)
  }
}

type Deps = {
  store: JsonFile<StoredStats>
  scan: JsonFile<ScanState>
  prices: Prices
  emit: Emit
  projects: () => Project[]
  projectOf: (worktreeId: string) => string | null
  conversations: () => { agentId: AgentId; sessionId: string; accountId: string | null }[]
  accountsDir: string
  home?: string
  env?: NodeJS.ProcessEnv
  now?: () => number
}

export class Stats {
  private emitTimer: NodeJS.Timeout | null = null
  private running: Promise<void> | null = null
  private status: StatsState['status']
  private progress: number | null = null
  private updatedAt: number | null = null
  private agents = new Map<string, { state: AgentState; since: number; projectId: string | null; agentId: AgentId; accountId: string | null }>()
  private disposed = false

  constructor(private readonly deps: Deps) {
    this.status = Object.keys(deps.scan.value.files).length ? 'ready' : 'scanning'
  }

  private now = () => (this.deps.now ?? Date.now)()

  readonly api: HiveApi['stats'] = {
    get: async () => this.state(),
    refresh: () => this.scan()
  }

  /** Reads once at launch. After that only when asked: the Stats view asks when it opens. */
  start(): void {
    void this.deps.prices.load().then(() => {
      void this.deps.prices.update().then((changed) => changed && this.changed())
      return this.scan()
    })
  }

  dispose(): void {
    this.disposed = true
    if (this.emitTimer) clearTimeout(this.emitTimer)
    for (const [id] of this.agents) this.terminalClosed(id)
    this.deps.store.flush()
    this.deps.scan.flush()
  }

  /** Counts started agents and the time they work, for those whose logs do not tell. */
  terminalChanged(info: TerminalInfo): void {
    const agent = info.agent
    if (!agent || MEASURED.includes(agent.id)) return
    const now = this.now()
    const before = this.agents.get(info.id)
    const projectId = this.deps.projectOf(info.worktreeId)
    // A terminal restored at launch is not a new agent.
    const who = { projectId, agentId: agent.id, accountId: agent.accountId }
    if (!before && agent.state === 'starting' && now - agent.since < 15_000) this.addActivity(now, who, { agentsStarted: 1, workMs: 0 })
    if (before?.state === 'working' && agent.state !== 'working') this.addActivity(now, before, { agentsStarted: 0, workMs: now - before.since })
    const since = agent.state === 'working' && before?.state === 'working' ? before.since : now
    this.agents.set(info.id, { state: agent.state, since, ...who })
  }

  terminalClosed(id: string): void {
    const before = this.agents.get(id)
    if (before?.state === 'working') this.addActivity(this.now(), before, { agentsStarted: 0, workMs: this.now() - before.since })
    this.agents.delete(id)
  }

  private addActivity(
    at: number,
    { projectId, agentId, accountId }: { projectId: string | null; agentId: AgentId; accountId: string | null },
    add: { agentsStarted: number; workMs: number }
  ): void {
    const value = this.deps.store.value
    const key = `${dayOf(at)}|${projectId ?? ''}|${agentId}|${accountId ?? ''}`
    const old = value.activity[key] ?? { agentsStarted: 0, workMs: 0 }
    this.deps.store.set({ ...value, activity: { ...value.activity, [key]: { agentsStarted: old.agentsStarted + add.agentsStarted, workMs: old.workMs + Math.max(0, add.workMs) } } })
    this.changed()
  }

  /** Reads what the logs gained. Calls during a scan wait for it. */
  scan(): Promise<void> {
    this.running ??= this.read().finally(() => (this.running = null))
    return this.running
  }

  private learnOwners(): void {
    const value = this.deps.store.value
    let owners: StoredStats['owners'] | null = null
    for (const { agentId, sessionId, accountId } of this.deps.conversations()) {
      if (agentId !== 'claude' && agentId !== 'codex' && agentId !== 'opencode') continue
      const key = `${agentId}:${sessionId}`
      if (value.owners[key] === accountId) continue
      owners ??= { ...value.owners }
      owners[key] = accountId
    }
    if (owners) this.deps.store.set({ ...value, owners })
  }

  private async logs(): Promise<(Log & { size: number })[]> {
    const home = this.deps.home ?? homedir()
    const found = new Map<string, Log & { size: number }>()
    for (const folder of logFolders(home, this.deps.env ?? process.env, this.deps.accountsDir)) {
      const paths: string[] = []
      // Claude Code keeps subagents two levels under a project; Codex files are under year, month and day.
      if (folder.path === this.deps.accountsDir) {
        const accounts = await readdir(folder.path).catch(() => [])
        for (const account of accounts) await walk(join(folder.path, account, folder.provider === 'claude' ? 'projects' : 'sessions'), 4, paths)
      } else await walk(folder.path, 4, paths)
      for (const path of paths) {
        const real = await realpath(path).catch(() => null)
        const info = real ? await stat(real).catch(() => null) : null
        if (real && info?.isFile() && !found.has(real)) found.set(real, { path: real, provider: folder.provider, size: info.size })
      }
    }
    return [...found.values()]
  }

  private async read(): Promise<void> {
    if (this.disposed) return
    this.learnOwners()
    const logs = await this.logs()
    if (!this.deps.store.value.timed) await this.timeOldLogs(logs)
    const files = this.deps.scan.value.files
    const todo = logs.filter((log) => files[log.path]?.size !== log.size)
    const total = todo.reduce((sum, log) => sum + Math.max(0, log.size - (files[log.path]?.offset ?? 0)), 0)
    let done = 0
    for (const log of todo) {
      if (this.disposed) return
      done += await this.readFile(log, (bytes) => {
        if (this.status === 'scanning') {
          this.progress = total ? Math.min(1, (done + bytes) / total) : null
          this.changed()
        }
      })
    }
    await this.readOpenCode()
    this.forget()
    this.status = 'ready'
    this.progress = null
    this.updatedAt = this.now()
    this.changed()
  }

  private async readOpenCode(): Promise<void> {
    const path = openCodeDatabase(this.deps.home ?? homedir(), this.deps.env ?? process.env)
    const read = await readOpenCode(path, this.deps.scan.value.cursors[path] ?? 0).catch((error: unknown) => {
      console.warn('[hive] could not read OpenCode usage', error)
      return null
    })
    if (!read) return
    this.add(read.found)
    const scan = this.deps.scan.value
    this.deps.scan.set({ ...scan, cursors: { ...scan.cursors, [path]: read.cursor } })
  }

  /** Reads whole lines from where the last read stopped. Returns the bytes read. */
  private async readFile(log: Log & { size: number }, progress: (bytes: number) => void): Promise<number> {
    const saved = this.deps.scan.value.files[log.path]
    // A file that shrank was rewritten. Claude's replies are deduped; Codex's would count again, which is rare enough.
    const fresh = !saved || saved.offset > log.size
    let offset = fresh ? 0 : saved.offset
    const reader: ReaderState = fresh ? newReaderState() : structuredClone(saved.reader)
    const readLine = log.provider === 'claude' ? readClaudeLine : readCodexLine
    const start = offset
    const found: Found[] = []
    const end = await this.readLines(log.path, start, Infinity, (line) => found.push(...readLine(line, reader)), (at) => progress(at - start))
    if (end === null) return 0
    offset = end
    this.add(found)
    const scan = this.deps.scan.value
    this.deps.scan.set({ ...scan, files: { ...scan.files, [log.path]: { size: log.size, offset, reader } } })
    return offset - start
  }

  /** Gives each whole line between two offsets. Returns where the last one ended, or null when the file cannot be opened. */
  private async readLines(path: string, from: number, to: number, onLine: (line: string) => void, progress?: (offset: number) => void): Promise<number | null> {
    const handle = await open(path, 'r').catch(() => null)
    if (!handle) return null
    let offset = from
    try {
      let carry = Buffer.alloc(0)
      for (;;) {
        const size = Math.min(CHUNK, to - offset - carry.length)
        if (size <= 0) break
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(size), 0, size, offset + carry.length)
        if (!bytesRead) break
        const data = carry.length ? Buffer.concat([carry, buffer.subarray(0, bytesRead)]) : buffer.subarray(0, bytesRead)
        const end = data.lastIndexOf(10)
        if (end < 0) {
          carry = data
          continue
        }
        for (const line of data.toString('utf8', 0, end).split('\n')) if (line) onLine(line)
        offset += end + 1
        carry = data.subarray(end + 1)
        progress?.(offset)
        // Keeps the window responsive through a large first read.
        await yieldToLoop()
      }
    } finally {
      await handle.close()
    }
    return offset
  }

  /** Once, adds the work in what 0.1.7 and before already read. Tokens stay as they are: reading those again would count them twice. */
  private async timeOldLogs(logs: (Log & { size: number })[]): Promise<void> {
    const work: Record<string, number> = {}
    const helpers = new Set<string>()
    const counted = new Set<string>()
    const readers = new Map<string, ReaderState>()
    const take = (found: Found[]) => {
      for (const { spent, worked, key } of found) {
        if (key && counted.has(key)) continue
        if (key) counted.add(key)
        if (worked) addWork(work, worked)
        if (spent?.helper) helpers.add(`${spent.provider}:${spent.session}`)
      }
    }
    for (const log of logs) {
      const saved = this.deps.scan.value.files[log.path]
      if (!saved || saved.offset > log.size) continue
      const reader = newReaderState()
      const readLine = log.provider === 'claude' ? readClaudeLine : readCodexLine
      await this.readLines(log.path, 0, saved.offset, (line) => take(readLine(line, reader)))
      if (this.disposed) return
      readers.set(log.path, reader)
    }
    const path = openCodeDatabase(this.deps.home ?? homedir(), this.deps.env ?? process.env)
    const cursor = this.deps.scan.value.cursors[path]
    if (cursor) take((await readOpenCode(path, 0, cursor).catch(() => null))?.found ?? [])
    if (this.disposed) return

    const scan = this.deps.scan.value
    const files = { ...scan.files }
    for (const [file, { lastAt, workMs, lastKey, helperFile, helperSession }] of readers)
      files[file] = { ...files[file]!, reader: { ...files[file]!.reader, lastAt, workMs, lastKey, helperFile, helperSession } }
    this.deps.scan.set({ ...scan, files })
    const value = this.deps.store.value
    const sessions = { ...value.sessions }
    for (const id of helpers) if (sessions[id]) sessions[id] = { ...sessions[id], helper: true }
    this.deps.store.set({ ...value, sessions, work, timed: true })
  }

  private add(found: Found[]): void {
    if (!found.length) return
    const value = this.deps.store.value
    const scan = this.deps.scan.value
    const rows = { ...value.rows }
    const sessions = { ...value.sessions }
    const pullRequests = { ...value.pullRequests }
    const seen = { ...scan.seen }
    const work = { ...value.work }
    for (const { spent, opened, worked, key } of found) {
      if (opened && !pullRequests[opened.url]) pullRequests[opened.url] = { at: opened.at, folder: opened.folder, provider: opened.provider, session: opened.session }
      if (key) {
        if (seen[key] !== undefined) continue
        seen[key] = Math.floor((spent ?? worked)!.at / 86_400_000)
      }
      if (worked) addWork(work, worked)
      if (!spent) continue
      const id = `${spent.provider}:${spent.session}`
      const rowKey = `${dayOf(spent.at)}|${spent.provider}|${spent.model}|${spent.session}`
      const row = rows[rowKey] ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 0, reportedCost: 0 }
      rows[rowKey] = {
        input: row.input + spent.input, output: row.output + spent.output, cacheRead: row.cacheRead + spent.cacheRead,
        cacheWrite: row.cacheWrite + spent.cacheWrite, cacheWrite1h: row.cacheWrite1h + spent.cacheWrite1h, messages: row.messages + 1,
        reportedCost: row.reportedCost + (spent.reportedCost ?? 0)
      }
      const session = sessions[id]
      sessions[id] = {
        folder: spent.folder || session?.folder || '',
        branch: spent.branch ?? session?.branch ?? null,
        start: Math.min(session?.start ?? spent.at, spent.at),
        end: Math.max(session?.end ?? spent.at, spent.at),
        helper: (session?.helper ?? true) && !!spent.helper
      }
    }
    this.deps.store.set({ ...value, rows, sessions, work, pullRequests })
    this.deps.scan.set({ ...scan, seen })
    this.changed()
  }

  private forget(): void {
    const scan = this.deps.scan.value
    const oldest = Math.floor(this.now() / 86_400_000) - KEEP_KEYS_DAYS
    const seen = Object.fromEntries(Object.entries(scan.seen).filter(([, day]) => day >= oldest))
    if (Object.keys(seen).length !== Object.keys(scan.seen).length) this.deps.scan.set({ ...scan, seen })
  }

  private changed(): void {
    if (this.emitTimer || this.disposed) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.deps.emit('stats.changed', this.state())
    }, EMIT_EVERY_MS)
  }

  state(): StatsState {
    const { rows, sessions, work, activity, pullRequests, owners } = this.deps.store.value
    const projects = this.deps.projects()
    const projectOfFolder = new Map<string, string | null>()
    const projectFor = (folder: string) => {
      if (!projectOfFolder.has(folder)) projectOfFolder.set(folder, projectAt(projects, folder))
      return projectOfFolder.get(folder)!
    }
    // OpenBot gives each of its agents a folder here, and one for all of them.
    const bots = ['Agents', 'Shared'].map((name) => `${(this.deps.home ?? homedir()).replaceAll('\\', '/')}/OpenBot/${name}/`)
    const isBot = (folder: string) => bots.some((root) => `${folder.replaceAll('\\', '/')}/`.startsWith(root))
    const table = this.deps.prices.table
    const unpriced = new Set<string>()
    const spend = new Map<string, SpendRow>()
    const perSession = new Map<string, SpendSession & { byModel: Map<string, number> }>()
    for (const [key, row] of Object.entries(rows)) {
      const [day, provider, model, ...rest] = key.split('|') as [string, Provider, string, ...string[]]
      const session = rest.join('|')
      const id = `${provider}:${session}`
      const meta = sessions[id]
      const folder = meta?.folder ?? ''
      const accountId = owners[id] ?? null
      const projectId = projectFor(folder)
      const price = findPrice(table, model)
      // OpenCode prices what it runs, free models included.
      if (!price && provider !== 'opencode') unpriced.add(model)
      const cost = price ? costOf(price, row) : row.reportedCost
      const spendKey = `${day}|${provider}|${model}|${accountId ?? ''}|${folder}`
      const old = spend.get(spendKey)
      spend.set(spendKey, {
        day, provider, model, accountId, projectId, folder, openbot: isBot(folder),
        input: (old?.input ?? 0) + row.input, output: (old?.output ?? 0) + row.output, cacheRead: (old?.cacheRead ?? 0) + row.cacheRead,
        cacheWrite: (old?.cacheWrite ?? 0) + row.cacheWrite, messages: (old?.messages ?? 0) + row.messages, cost: (old?.cost ?? 0) + cost
      })
      const s = perSession.get(id) ?? {
        id: session, provider, model, accountId, projectId, folder, openbot: isBot(folder), branch: meta?.branch ?? null, start: meta?.start ?? 0, end: meta?.end ?? 0,
        input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0, cost: 0, byModel: new Map<string, number>()
      }
      s.input += row.input
      s.output += row.output
      s.cacheRead += row.cacheRead
      s.cacheWrite += row.cacheWrite
      s.messages += row.messages
      s.cost += cost
      s.byModel.set(model, (s.byModel.get(model) ?? 0) + cost + row.output)
      perSession.set(id, s)
    }
    const shown = [...perSession.values()]
      .sort((a, b) => b.end - a.end)
      .map(({ byModel, ...s }) => ({ ...s, model: [...byModel].sort((a, b) => b[1] - a[1])[0]?.[0] ?? s.model }))
    const active = new Map<string, ActivityRow>()
    const act = (day: string, id: string, agentsStarted: number, workMs: number) => {
      const session = sessions[id]
      if (!session) return
      const agentId = id.slice(0, id.indexOf(':')) as AgentId
      const projectId = projectFor(session.folder)
      const accountId = owners[id] ?? null
      const openbot = isBot(session.folder)
      const key = `${day}|${projectId ?? ''}|${agentId}|${accountId ?? ''}|${openbot}`
      const row = active.get(key) ?? { day, projectId, agentId, accountId, openbot, agentsStarted: 0, workMs: 0 }
      active.set(key, { ...row, agentsStarted: row.agentsStarted + agentsStarted, workMs: row.workMs + workMs })
    }
    for (const [id, session] of Object.entries(sessions)) if (!session.helper) act(dayOf(session.start), id, 1, 0)
    for (const [key, ms] of Object.entries(work)) act(key.slice(0, 10), key.slice(11), 0, ms)
    const activityRows = [...active.values()]
    for (const [key, a] of Object.entries(activity)) {
      const [day, projectId, agentId, accountId] = key.split('|') as [string, string, AgentId, string]
      // 0.1.6 and 0.1.7 also watched agents whose logs are now counted.
      if (agentId && !MEASURED.includes(agentId)) activityRows.push({ day, projectId: projectId || null, agentId, accountId: accountId || null, openbot: false, ...a })
    }
    const starts = [...Object.values(sessions).map((s) => s.start), ...Object.values(pullRequests).map((p) => p.at)].filter((at) => at > 0)
    const firstActive = activityRows.map((a) => a.day).sort()[0]
    if (firstActive) starts.push(new Date(firstActive + 'T00:00:00').getTime())
    return {
      status: this.status,
      progress: this.progress,
      since: starts.length ? Math.min(...starts) : null,
      updatedAt: this.updatedAt,
      spend: [...spend.values()].sort((a, b) => a.day.localeCompare(b.day)),
      sessions: shown,
      activity: activityRows.sort((a, b) => a.day.localeCompare(b.day)),
      pullRequests: Object.entries(pullRequests)
        .map(([url, p]) => ({ url, at: p.at, provider: p.provider, projectId: projectFor(p.folder), openbot: isBot(p.folder), accountId: owners[`${p.provider}:${p.session}`] ?? null }))
        .sort((a, b) => b.at - a.at),
      unpriced: [...unpriced].sort(),
      measured: MEASURED
    }
  }
}
