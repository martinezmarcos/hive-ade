import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  AGENT_IDS, BOT_AGENTS, HiveError, INBOX_PROVIDERS, itemPrompt, nextRunAt, triggerMatches,
  type Automation, type AutomationRun, type AutomationsState, type HiveApi, type InboxDetail, type InboxItem, type Project, type Worktree
} from '@shared/contract'
import type { Emit } from './events'
import type { JsonFile } from './json-file'
import { PROVIDERS } from './inbox/providers'
import { slug } from './slug'

const TICK_MS = 15_000
/** A run missed by less than this, because the computer slept or Hive was closed, still happens. */
const GRACE_MS = 60 * 60_000
/** Many items can arrive at once, after a holiday or a bulk edit. */
const MAX_PER_REFRESH = 3
const MAX_RUNS = 100

const trigger = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('schedule'), every: z.enum(['hour', 'day', 'weekday', 'week']),
    hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59), day: z.number().int().min(0).max(6)
  }),
  z.object({ kind: z.literal('inbox'), provider: z.enum(INBOX_PROVIDERS).nullable(), item: z.enum(['issue', 'pull']).nullable() })
])
const input = z.object({
  name: z.string().trim().min(1).max(100), prompt: z.string().trim().min(1).max(20_000), agentId: z.enum(AGENT_IDS),
  // Saved before there were bots here, it has none.
  harnessId: z.string().min(1).max(200).nullable().default(null),
  projectId: z.string().min(1), place: z.enum(['new-worktree', 'checkout']), trigger, enabled: z.boolean()
})
const automation = input.extend({ id: z.string().min(1), nextRunAt: z.number().nullable() })
const run = z.object({
  id: z.string(), automationId: z.string(), startedAt: z.number(), cause: z.enum(['schedule', 'inbox', 'manual']),
  status: z.enum(['started', 'failed', 'skipped']), note: z.string().nullable(), worktreeId: z.string().nullable(), terminalId: z.string().nullable()
})
/** Drops broken entries one by one, so a single bad record never takes the rest with it. */
const listOf = <T>(schema: z.ZodType<T>) =>
  z.array(z.unknown()).catch([]).transform((items) => items.flatMap((item) => schema.safeParse(item).data ?? []))
const schema = z.object({ automations: listOf(automation), runs: listOf(run) })
export const parseAutomations = (raw: unknown): AutomationsState => schema.parse(raw && typeof raw === 'object' ? raw : {})

type Deps = {
  store: JsonFile<AutomationsState>
  emit: Emit
  project: (id: string) => Project | null
  createWorktree: HiveApi['worktrees']['create']
  terminals: Pick<HiveApi['terminals'], 'create' | 'list' | 'rename'>
  detail: (itemId: string) => Promise<InboxDetail>
  now?: () => number
}

/** Starts agents at a time or when the inbox gets something new. Only while Hive is open. */
export class Automations {
  private timer: NodeJS.Timeout | null = null
  private readonly now: () => number
  /** Runs go one after another: two at once could ask Git for the same worktree. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now
  }

  start(): void {
    this.timer = setInterval(() => this.tick(), TICK_MS)
    this.tick()
  }
  dispose(): void {
    if (this.timer) clearInterval(this.timer)
  }

  private edit(change: (state: AutomationsState) => AutomationsState): void {
    this.deps.store.set(change(this.deps.store.value))
    this.deps.emit('automations.changed', this.deps.store.value)
  }
  private find(id: string): Automation {
    const found = this.deps.store.value.automations.find((a) => a.id === id)
    if (!found) throw new HiveError('not-found', 'That automation no longer exists.')
    return found
  }

  tick(): void {
    const now = this.now()
    for (const { id, enabled, trigger, nextRunAt: due } of this.deps.store.value.automations) {
      if (!enabled || due === null || due > now) continue
      // Moved first, so a slow or failing run is never started twice. Only the last missed time counts.
      let last = due
      for (let next = nextRunAt(trigger, last); next !== null && next <= now; next = nextRunAt(trigger, last)) last = next
      this.edit((s) => ({ ...s, automations: s.automations.map((a) => (a.id === id ? { ...a, nextRunAt: nextRunAt(trigger, now) } : a)) }))
      if (now - last <= GRACE_MS) void this.launch(id, 'schedule')
      else this.record({ automationId: id, cause: 'schedule', status: 'skipped', note: 'Hive was closed at that time.' })
    }
  }

  async onInbox(items: InboxItem[]): Promise<void> {
    for (const { id, enabled, trigger } of this.deps.store.value.automations) {
      const matching = enabled ? items.filter((item) => triggerMatches(trigger, item)) : []
      for (const item of matching.slice(0, MAX_PER_REFRESH)) await this.launch(id, 'inbox', item)
      const left = matching.length - MAX_PER_REFRESH
      if (left > 0) this.record({ automationId: id, cause: 'inbox', status: 'skipped', note: `${left} more arrived at once. Start them from the inbox.` })
    }
  }

  private record(entry: Pick<AutomationRun, 'automationId' | 'cause' | 'status' | 'note'> & Partial<AutomationRun>): AutomationRun {
    const added: AutomationRun = { id: `r-${randomUUID()}`, startedAt: this.now(), worktreeId: null, terminalId: null, ...entry }
    this.edit((s) => ({ ...s, runs: [added, ...s.runs].slice(0, MAX_RUNS) }))
    return added
  }

  private launch(id: string, cause: AutomationRun['cause'], item?: InboxItem): Promise<AutomationRun> {
    const task = this.queue.then(() => this.begin(id, cause, item))
    this.queue = task.catch(() => {})
    return task
  }

  private async begin(id: string, cause: AutomationRun['cause'], item?: InboxItem): Promise<AutomationRun> {
    const base = { automationId: id, cause, note: item ? `${item.key} ${item.title}` : null }
    try {
      const { name, prompt, agentId, harnessId, projectId, place } = this.find(id)
      const project = this.deps.project(projectId)
      if (!project) throw new HiveError('not-found', 'Its project is no longer in Hive.')
      if (cause === 'schedule') {
        const last = this.deps.store.value.runs.find((r) => r.automationId === id && r.terminalId)
        const open = last && (await this.deps.terminals.list()).find((t) => t.id === last.terminalId)
        if (open?.agent?.state === 'working') return this.record({ ...base, status: 'skipped', note: 'The previous run is still working.' })
      }
      // Without its description an item can still be worked on: the agent has the title and the link.
      const description = item ? await this.deps.detail(item.id).then((d) => d.body, () => '') : ''
      const worktree = place === 'checkout' ? project.worktrees.find((w) => w.isPrimary) : await this.worktreeFor(project, name, item)
      if (!worktree) throw new HiveError('not-found', 'The project folder was not found.')
      const terminal = await this.deps.terminals.create({
        worktreeId: worktree.id, agentId, cols: 120, rows: 32, task: true, ...(harnessId ? { harnessId } : {}),
        prompt: item ? itemPrompt(prompt, item, PROVIDERS[item.provider].name, description) : prompt
      })
      await this.deps.terminals.rename(terminal.id, item ? `${name} · ${item.key}` : name).catch(() => {})
      return this.record({ ...base, status: 'started', worktreeId: worktree.id, terminalId: terminal.id })
    } catch (error) {
      if (!(error instanceof HiveError)) console.error('[hive] an automation could not start', error)
      return this.record({ ...base, status: 'failed', note: error instanceof HiveError ? error.message : 'It could not start. Details are in the log.' })
    }
  }

  private async worktreeFor(project: Project, name: string, item?: InboxItem): Promise<Worktree | undefined> {
    if (!project.isGitRepo) return project.worktrees[0]
    const at = new Date(this.now())
    const two = (n: number) => String(n).padStart(2, '0')
    const stamp = `${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}`
    const label = `${slug(item ? `${name} ${item.key}` : name, 'automation')}-${stamp}`
    for (let attempt = 1; ; attempt++) {
      const unique = attempt === 1 ? label : `${label}-${attempt}`
      try {
        return await this.deps.createWorktree({ projectId: project.id, name: unique, branch: `auto/${unique}`, baseRef: null })
      } catch (error) {
        if (!(error instanceof HiveError && error.code === 'conflict') || attempt === 5) throw error
      }
    }
  }

  readonly api: HiveApi['automations'] = {
    list: async () => this.deps.store.value,
    save: async (id, value) => {
      const parsed = input.safeParse(value)
      if (!parsed.success) throw new HiveError('invalid', 'Give it a name, what to do, and when.')
      if (parsed.data.harnessId && !(BOT_AGENTS as readonly string[]).includes(parsed.data.agentId)) throw new HiveError('invalid', 'Bots work with Claude Code, Codex and OpenCode only.')
      if (!this.deps.project(parsed.data.projectId)) throw new HiveError('not-found', 'That project is no longer in Hive.')
      if (id !== null) this.find(id)
      const saved: Automation = { ...parsed.data, id: id ?? `a-${randomUUID()}`, nextRunAt: parsed.data.enabled ? nextRunAt(parsed.data.trigger, this.now()) : null }
      this.edit((s) => ({ ...s, automations: id === null ? [...s.automations, saved] : s.automations.map((a) => (a.id === id ? saved : a)) }))
      return saved
    },
    remove: async (id) => {
      this.find(id)
      this.edit((s) => ({ automations: s.automations.filter((a) => a.id !== id), runs: s.runs.filter((r) => r.automationId !== id) }))
    },
    run: async (id) => {
      this.find(id)
      const result = await this.launch(id, 'manual')
      if (result.status === 'failed') throw new HiveError('internal', result.note ?? 'It could not start.')
      return result
    }
  }
}
