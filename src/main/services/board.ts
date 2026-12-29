import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  AGENT_IDS, BOARD_COLUMNS, BOT_AGENTS, cardLead, cardOverlaps, cardPull, columnAfter, firstIn, HiveError, INBOX_PROVIDERS, isOpenWork, itemPrompt, MAX_CARD_NOTES, MAX_CARD_TITLE, moveCard,
  type AgentState, type BoardColumn, type Card, type CardOverlap, type HiveApi, type InboxDetail, type Project, type PullRequest, type Settings, type TerminalInfo, type Worktree
} from '@shared/contract'
import type { Emit } from './events'
import { PROVIDERS } from './inbox/providers'
import type { JsonFile } from './json-file'
import { slug } from './slug'

/** Names tried for a new worktree before giving up. */
const MAX_NAMES = 50

const input = z.object({
  title: z.string().transform((text) => text.replace(/\s+/g, ' ').trim()).pipe(z.string().min(1).max(MAX_CARD_TITLE)),
  notes: z.string().trim().max(MAX_CARD_NOTES), projectId: z.string().min(1), agentId: z.enum(AGENT_IDS), harnessId: z.string().min(1).max(200).nullable(),
  place: z.enum(['new-worktree', 'checkout']),
  item: z.object({ id: z.string().min(1), provider: z.enum(INBOX_PROVIDERS), key: z.string(), title: z.string(), url: z.string() }).nullable()
})
const column = z.enum(BOARD_COLUMNS)
const text = z.string().nullable().catch(null)
const number = z.number().nullable().catch(null)
const card = input.extend({
  id: z.string().min(1), column, createdAt: z.number(), movedAt: z.number(), startedAt: number, worktreeId: text, terminalId: text, branch: text, mergedPull: number
})
/** Drops broken cards one by one, so a single bad record never takes the rest with it. */
export const parseBoard = (raw: unknown): Card[] => z.array(z.unknown()).catch([]).parse(raw).flatMap((item) => card.safeParse(item).data ?? [])

type Deps = {
  store: JsonFile<Card[]>
  emit: Emit
  settings: () => Settings
  project: (id: string) => Project | null
  createWorktree: HiveApi['worktrees']['create']
  /** Every branch of the repository of a worktree, the remote ones with their remote. */
  branches: (worktreeId: string) => Promise<string[]>
  terminals: Pick<HiveApi['terminals'], 'create' | 'list' | 'rename'>
  /** The files that each of these worktrees of one repository changed. */
  touched: (worktreeIds: string[], primaryId: string) => Promise<Map<string, Set<string>>>
  detail: (itemId: string) => Promise<InboxDetail>
  now?: () => number
}

/** Tasks as cards. Each one starts an agent, and follows what that agent does. */
export class Board {
  private readonly now: () => number
  /** The last state seen of each agent. Only entering one moves a card, so what the user moved by hand stays. */
  private readonly states = new Map<string, AgentState>()
  private readonly starting = new Set<string>()
  private comparing: Promise<CardOverlap[]> | null = null
  /** Starts go one after another: two at once could take the same name for their worktree. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: Deps, open: TerminalInfo[] = []) {
    this.now = deps.now ?? Date.now
    for (const { id, agent } of open) if (agent) this.states.set(id, agent.state)
  }

  private get cards(): Card[] {
    return this.deps.store.value
  }
  private set(cards: Card[]): void {
    if (cards === this.cards) return
    this.deps.store.set(cards)
    this.deps.emit('board.changed', cards)
  }
  private find(id: string): Card {
    const found = this.cards.find((c) => c.id === id)
    if (!found) throw new HiveError('not-found', 'That card no longer exists.')
    return found
  }
  /** Changes a card and, with `column`, takes it to the top of that one, where what just happened is seen. */
  private edit(id: string, patch: Partial<Card>, to: BoardColumn | null = null): void {
    const cards = this.cards.map((c) => (c.id === id ? { ...c, ...patch } : c))
    this.set(to && to !== this.find(id).column ? this.moved(cards, id, to, firstIn(cards, to)) : cards)
  }
  private moved(cards: Card[], id: string, to: BoardColumn, beforeId: string | null): Card[] {
    const from = cards.find((c) => c.id === id)?.column
    const next = moveCard(cards, id, to, beforeId)
    return from === to ? next : next.map((c) => (c.id === id ? { ...c, movedAt: this.now() } : c))
  }

  terminalChanged({ id, agent }: Pick<TerminalInfo, 'id' | 'agent'>): void {
    if (!agent || this.states.get(id) === agent.state) return
    this.states.set(id, agent.state)
    for (const card of this.cards.filter((c) => c.terminalId === id)) this.follow(card, agent.state)
  }
  private follow(card: Card, state: AgentState): void {
    const to = columnAfter(card.column, state)
    if (to) this.edit(card.id, {}, to)
  }
  terminalClosed(id: string): void {
    this.states.delete(id)
  }
  /** Its agent was started again in another terminal, with the same conversation. */
  continued(from: string, to: string): void {
    for (const { id } of this.cards.filter((c) => c.terminalId === from)) this.edit(id, { terminalId: to })
  }

  pullsChanged(pulls: PullRequest[]): void {
    for (const card of this.cards) {
      if (card.column === 'todo' || !card.branch) continue
      // The agent may have made a branch of its own in there. After the worktree is gone, the first one is all there is.
      const tree = this.deps.project(card.projectId)?.worktrees.find((w) => w.id === card.worktreeId)
      const pull = [tree?.branch ?? null, card.branch].map((branch) => cardPull(card, branch, pulls)).find((p) => p !== undefined)
      // Once for each pull request, so a card taken out of done stays out.
      if (pull?.state === 'merged' && pull.number !== card.mergedPull) this.edit(card.id, { mergedPull: pull.number }, 'done')
    }
  }

  private async begin(id: string): Promise<Card> {
    const card = this.find(id)
    const project = this.deps.project(card.projectId)
    if (!project) throw new HiveError('not-found', 'Its project is no longer in Hive.')
    const open = (await this.deps.terminals.list()).find((t) => t.id === card.terminalId)
    if (open && open.exitCode === null) throw new HiveError('conflict', 'Its agent is open already.')
    const { worktree, branch, kept } = await this.placeFor(card, project)
    // Without its description an item can still be worked on: the agent has the title and the link.
    const description = card.item ? await this.deps.detail(card.item.id).then((d) => d.body, () => '') : ''
    const lead = cardLead(card, kept && card.startedAt !== null)
    // Kept before the agent opens: when that fails, the next try goes on in this worktree.
    this.edit(id, { worktreeId: worktree.id, branch })
    const terminal = await this.deps.terminals.create({
      worktreeId: worktree.id, agentId: card.agentId, cols: 120, rows: 32, task: true,
      ...(card.harnessId ? { harnessId: card.harnessId } : {}),
      prompt: card.item ? itemPrompt(lead, card.item, PROVIDERS[card.item.provider].name, description) : lead
    })
    this.edit(id, { terminalId: terminal.id, startedAt: this.now() }, 'doing')
    // A quick one can be done before its card knew which terminal to follow.
    const state = this.states.get(terminal.id)
    if (state) this.follow(this.find(id), state)
    await this.deps.terminals.rename(terminal.id, card.title.slice(0, 80)).catch(() => {})
    return this.find(id)
  }

  /** `kept`: what was done there before is still there. */
  private async placeFor(card: Card, project: Project): Promise<{ worktree: Worktree; branch: string | null; kept: boolean }> {
    if (card.place === 'checkout' || !project.isGitRepo) {
      const primary = project.worktrees.find((w) => w.isPrimary) ?? project.worktrees[0]
      if (!primary) throw new HiveError('not-found', 'The project folder was not found.')
      return { worktree: primary, branch: null, kept: card.branch === null }
    }
    const before = card.branch ? project.worktrees.find((w) => w.id === card.worktreeId) : undefined
    if (before) return { worktree: before, branch: card.branch, kept: true }
    const { branchPrefix } = this.deps.settings().git
    const primary = project.worktrees[0]
    // A branch that is there already is taken as it is, so a new card has to have a new name.
    const taken = primary ? await this.deps.branches(primary.id) : []
    const base = slug(card.item ? `${card.item.key} ${card.title}` : card.title, 'card')
    // The worktree was removed and its branch stayed: the work goes on from there.
    if (card.branch && taken.includes(card.branch)) {
      const name = card.branch.split('/').at(-1)!
      return { worktree: await this.deps.createWorktree({ projectId: project.id, name, branch: card.branch, baseRef: null }), branch: card.branch, kept: true }
    }
    for (let attempt = 1; ; attempt++) {
      const name = attempt === 1 ? base : `${base}-${attempt}`
      const branch = branchPrefix + name
      if (taken.some((b) => b === branch || b.slice(b.indexOf('/') + 1) === branch) && attempt < MAX_NAMES) continue
      try {
        return { worktree: await this.deps.createWorktree({ projectId: project.id, name, branch, baseRef: null }), branch, kept: false }
      } catch (error) {
        if (!(error instanceof HiveError && error.code === 'conflict') || attempt >= MAX_NAMES) throw error
      }
    }
  }

  private async findOverlaps(): Promise<CardOverlap[]> {
    const touched = new Map<string, Set<string>>()
    const open = this.cards.filter(isOpenWork)
    for (const projectId of new Set(open.map((c) => c.projectId))) {
      const project = this.deps.project(projectId)
      const primary = project?.worktrees.find((w) => w.isPrimary)
      if (!project?.isGitRepo || !primary) continue
      const trees = project.worktrees.filter((w) => open.some((c) => c.worktreeId === w.id)).map((w) => w.id)
      if (trees.length < 2) continue
      // One repository that cannot be read must not hide what is known of the others.
      const found = await this.deps.touched(trees, primary.id).catch((error: unknown) => (console.error('[hive] could not compare the cards of a project', error), null))
      for (const [id, paths] of found ?? []) touched.set(id, paths)
    }
    return cardOverlaps(this.cards, touched)
  }

  readonly api: HiveApi['board'] = {
    overlaps: () => (this.comparing ??= this.findOverlaps().finally(() => (this.comparing = null))),
    list: async () => this.cards,
    save: async (id, value) => {
      const parsed = input.safeParse(value)
      if (!parsed.success) {
        const [issue] = parsed.error.issues
        const long = issue?.code === 'too_big'
        throw new HiveError('invalid', long && issue.path[0] === 'title' ? `The title can have up to ${MAX_CARD_TITLE} characters.`
          : long && issue.path[0] === 'notes' ? `The notes can have up to ${MAX_CARD_NOTES} characters.` : 'Give it a title and a project.')
      }
      const { data } = parsed
      if (data.harnessId && !(BOT_AGENTS as readonly string[]).includes(data.agentId)) throw new HiveError('invalid', 'Bots work with Claude Code, Codex and OpenCode only.')
      const before = id === null ? null : this.find(id)
      if (before?.projectId !== data.projectId && !this.deps.project(data.projectId)) throw new HiveError('not-found', 'That project is no longer in Hive.')
      if (before) {
        const elsewhere = before.projectId !== data.projectId
        if (elsewhere && this.starting.has(before.id)) throw new HiveError('conflict', 'Its agent is starting. Try again in a moment.')
        this.edit(before.id, { ...data, ...(elsewhere && { worktreeId: null, terminalId: null, branch: null, startedAt: null, mergedPull: null }) })
        return this.find(before.id)
      }
      const at = this.now()
      const added: Card = {
        ...data, id: `c-${randomUUID()}`, column: 'todo', createdAt: at, movedAt: at, startedAt: null, worktreeId: null, terminalId: null, branch: null, mergedPull: null
      }
      this.set([...this.cards, added])
      return added
    },
    move: async (id, to, beforeId) => {
      this.find(id)
      if (!column.safeParse(to).success) throw new HiveError('invalid', 'There is no such column.')
      this.set(this.moved(this.cards, id, to, beforeId))
    },
    remove: async (ids) => {
      if (ids.some((id) => this.starting.has(id))) throw new HiveError('conflict', 'Its agent is starting. Try again in a moment.')
      if (this.cards.some((c) => ids.includes(c.id))) this.set(this.cards.filter((c) => !ids.includes(c.id)))
    },
    start: async (id) => {
      this.find(id)
      if (this.starting.has(id)) throw new HiveError('conflict', 'Its agent is starting already.')
      this.starting.add(id)
      const task = this.queue.then(() => this.begin(id))
      this.queue = task.catch(() => {})
      try {
        return await task
      } finally {
        this.starting.delete(id)
      }
    }
  }
}
