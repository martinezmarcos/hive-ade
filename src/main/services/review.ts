import { z } from 'zod'
import { HiveError, type HiveApi, type ReviewComment, type ReviewDraft } from '@shared/contract'
import { locateComment } from '@shared/review'
import { MAX_PROMPT } from './agents'
import type { Emit } from './events'
import type { JsonFile } from './json-file'
import type { SourceControl } from './source-control'
import type { Terminals } from './terminals'

const MAX_COMMENTS = 500
/** The agent can read the file. The quote only has to say which lines are meant. */
const MAX_QUOTE_LINES = 12
const MAX_LINE = 300
const MAX_MESSAGE = 100_000

const line = z.number().int().min(1)
const commentSchema: z.ZodType<ReviewComment> = z.object({
  id: z.string().min(1).max(200), path: z.string().min(1).max(4096), side: z.enum(['before', 'after']),
  startLine: line, endLine: line, quote: z.string().max(500_000), text: z.string().max(20_000).refine((text) => text.trim() !== '')
})
/** `lastTree`: the files when a review was last sent. */
type Saved = ReviewDraft & { lastTree?: string | undefined }
const draftSchema: z.ZodType<Saved> = z.object({
  base: z.string().nullable(),
  lastSentAt: z.number().optional().catch(undefined), lastTree: z.string().optional().catch(undefined),
  comments: z.array(z.unknown()).transform((items) => items.flatMap((item) => commentSchema.safeParse(item).data ?? []))
}) as never

/** By worktree. */
export type Reviews = Record<string, Saved>
export const parseReviews = (raw: unknown): Reviews =>
  raw && typeof raw === 'object'
    ? Object.fromEntries(Object.entries(raw).flatMap(([id, value]) => {
        const { data } = draftSchema.safeParse(value)
        return data ? [[id, data]] : []
      }))
    : {}

/** Lines of a file reach a terminal, where a control character is a command. */
const clean = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')

type Place = { comment: ReviewComment; /** Null when those lines are no longer there. */ now: { startLine: number; endLine: number } | null }

export function reviewMessage(places: Place[], note: string, base: string | null): string {
  const parts = places.map(({ comment, now }, i) => {
    const { startLine, endLine } = now ?? comment
    const range = startLine === endLine ? `line ${startLine}` : `lines ${startLine}-${endLine}`
    const where = comment.side === 'before' ? `${range} before your changes` : now ? range : `it was about ${range}, which changed since`
    const quoted = clean(comment.quote).split('\n').map((text) => (text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)}…` : text))
    const shown = quoted.length > MAX_QUOTE_LINES ? [...quoted.slice(0, MAX_QUOTE_LINES), '…'] : quoted
    const fence = '`'.repeat(Math.max(3, ...[...shown.join('\n').matchAll(/`+/g)].map(([run]) => run.length + 1)))
    return `${i + 1}. ${clean(comment.path).replaceAll('\n', ' ')}, ${where}:\n${fence}\n${shown.join('\n')}\n${fence}\n${clean(comment.text).trim()}`
  })
  const intro = `I reviewed the changes in this worktree${base ? ` since ${clean(base)}` : ''}. Address each comment. The quoted code is there to find the lines.`
  return [intro, clean(note).trim(), ...parts].filter(Boolean).join('\n\n')
}

type Deps = {
  store: JsonFile<Reviews>
  emit: Emit
  git: Pick<SourceControl, 'changesSince' | 'changesSinceTree' | 'snapshot' | 'api'>
  terminals: { create: HiveApi['terminals']['create']; message: Terminals['message'] }
  /** Rejects when the worktree is gone. */
  locate: (worktreeId: string) => unknown
}

export class Review {
  private readonly sending = new Set<string>()

  constructor(private readonly deps: Deps) {}

  private saved = (id: string): Saved => this.deps.store.value[id] ?? { base: null, comments: [] }
  private draft(id: string): ReviewDraft {
    const { lastTree: _tree, ...draft } = this.saved(id)
    return draft
  }

  private set(id: string, patch: Partial<Saved>): void {
    this.deps.locate(id)
    this.deps.store.set({ ...this.deps.store.value, [id]: { ...this.saved(id), ...patch } })
    this.deps.emit('review.changed', { worktreeId: id, draft: this.draft(id) })
  }

  /** Its worktrees go away. A new one in the same folder must not find the comments of the old one. */
  forget(ids: string[]): void {
    this.deps.store.set(Object.fromEntries(Object.entries(this.deps.store.value).filter(([id]) => !ids.includes(id))))
  }

  readonly api: HiveApi['review'] = {
    changes: async (id, options) => {
      const { base, lastTree } = this.saved(id)
      if (!options?.sinceLast) return this.deps.git.changesSince(id, base)
      if (!lastTree) throw new HiveError('not-found', 'No review was sent from here yet.')
      return this.deps.git.changesSinceTree(id, lastTree, base)
    },
    get: async (id) => (this.deps.locate(id), this.draft(id)),
    setBase: async (id, base) => {
      if (base !== null && !(await this.deps.git.api.branches(id)).some((b) => b.name === base)) throw new HiveError('not-found', 'That branch no longer exists.')
      this.set(id, { base })
    },
    saveComment: async (id, input) => {
      const { data } = commentSchema.safeParse(input)
      if (!data || data.endLine < data.startLine) throw new HiveError('invalid', 'That comment is not valid.')
      const { comments } = this.draft(id)
      const known = comments.some((c) => c.id === data.id)
      if (!known && comments.length >= MAX_COMMENTS) throw new HiveError('invalid', `A review has at most ${MAX_COMMENTS} comments.`)
      this.set(id, { comments: known ? comments.map((c) => (c.id === data.id ? data : c)) : [...comments, data] })
    },
    removeComments: async (id, ids) => this.set(id, { comments: this.draft(id).comments.filter((c) => !ids.includes(c.id)) }),
    send: async (id, target, note) => {
      if (this.sending.has(id)) throw new HiveError('conflict', 'This review is being sent already.')
      this.sending.add(id)
      try {
        const { comments } = this.draft(id)
        if (!comments.length) throw new HiveError('invalid', 'There are no comments to send.')
        const { base, from } = await this.deps.git.changesSince(id, this.draft(id).base)
        const diffs = new Map(await Promise.all([...new Set(comments.map((c) => c.path))].map(async (path) =>
          [path, await this.deps.git.api.diff(id, path, { type: 'since', hash: from })] as const)))
        const message = reviewMessage(comments.map((comment) => ({ comment, now: locateComment(comment, diffs.get(comment.path)![comment.side]) })), note, base)
        // Cutting it would lose comments without a word.
        if (message.length > ('agentId' in target ? MAX_PROMPT : MAX_MESSAGE)) {
          throw new HiveError('invalid', 'agentId' in target ? 'This review is too long to start an agent with. Send it to an open one.' : 'This review is too long for one message.')
        }
        // Before the agent has it, because it starts at once. A review is not held back for this.
        const lastTree = await this.deps.git.snapshot(id).catch(() => undefined)
        const sent = 'agentId' in target
          ? { terminalId: (await this.deps.terminals.create({ worktreeId: id, agentId: target.agentId, cols: 120, rows: 32, prompt: message })).id, submitted: true }
          : { terminalId: target.terminalId, submitted: await this.deps.terminals.message(target.terminalId, id, message) }
        // One edited or written meanwhile was not in the message.
        if (sent.submitted) this.set(id, { comments: this.draft(id).comments.filter((c) => !comments.includes(c)), lastTree, lastSentAt: lastTree ? Date.now() : undefined })
        return sent
      } finally {
        this.sending.delete(id)
      }
    }
  }
}
