/**
 * Reads what Claude Code and Codex write about each model reply. Neither says which login it ran
 * under, and both may write the same reply twice, so the caller dedupes and attributes.
 */

export type Provider = 'claude' | 'codex' | 'opencode'

export type Spent = {
  provider: Provider
  session: string
  model: string
  /** Unix ms. */
  at: number
  folder: string
  branch: string | null
  input: number
  output: number
  cacheRead: number
  /** All cache writes, the hour-long ones included. */
  cacheWrite: number
  cacheWrite1h: number
  /** What the agent itself estimated, used when Hive knows no price. */
  reportedCost?: number
  /** The session belongs to a helper another agent started. */
  helper?: boolean
}

export type Worked = { provider: Provider; session: string; at: number; ms: number }

/** A longer silence is a question left unanswered or a computer asleep, not work. */
export const LONGEST_STEP_MS = 10 * 60_000

export type Opened = { url: string; at: number; folder: string; provider: Provider; session: string }

/** What a file's reader remembers between reads, since a later line depends on earlier ones. */
export type ReaderState = {
  session: string
  model: string
  folder: string
  branch: string | null
  /** Codex reports running totals. */
  total: { input: number; cached: number; write: number; output: number } | null
  /** Tool calls that ran `gh pr create`, waiting for their output. */
  pending: string[]
  /** Claude: when the last message was written. Codex: when the open turn began. 0 for neither. */
  lastAt: number
  /** Claude: work not yet given to a reply, and the last reply given any. */
  workMs: number
  lastKey: string
  /** Codex: the file is a helper's, and the session it names now is one. A helper's file may go on to name its parent. */
  helperFile: boolean
  helperSession: boolean
}

export const newReaderState = (): ReaderState => ({
  session: '', model: '', folder: '', branch: null, total: null, pending: [],
  lastAt: 0, workMs: 0, lastKey: '', helperFile: false, helperSession: false
})

export type Found = { spent?: Spent; opened?: Opened; worked?: Worked; key?: string }

const PULL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/
const CREATES_PR = /\bgh\s+pr\s+create\b/
const n = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
const s = (value: unknown): string => (typeof value === 'string' ? value : '')
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const time = (value: unknown): number => {
  const at = Date.parse(s(value))
  return Number.isFinite(at) ? at : 0
}

/** Most lines are neither, and parsing them all would cost seconds over a large history. */
const worthParsing = (line: string): boolean =>
  line.includes('"usage"') || line.includes('"type":"user"') || line.includes('token_count') || line.includes('turn_context') || line.includes('session_meta') ||
  line.includes('task_started') || line.includes('task_complete') || line.includes('turn_aborted') ||
  CREATES_PR.test(line) || PULL.test(line)

export function readClaudeLine(line: string, state: ReaderState): Found[] {
  if (!worthParsing(line)) return []
  let entry: Record<string, unknown>
  try {
    entry = record(JSON.parse(line))
  } catch {
    return []
  }
  const message = record(entry.message)
  const at = time(entry.timestamp)
  if (s(entry.cwd)) state.folder = s(entry.cwd)
  if (s(entry.gitBranch)) state.branch = s(entry.gitBranch)
  if (s(entry.sessionId)) state.session = s(entry.sessionId)
  // A helper works while its parent waits for it, which is already counted.
  if (at && !entry.isSidechain && (entry.type === 'assistant' || entry.type === 'user')) {
    const step = state.lastAt ? at - state.lastAt : 0
    // Before a prompt, the agent was waiting for the user.
    const prompt = entry.type === 'user' && !list(message.content).some((block) => record(block).type === 'tool_result')
    if (!prompt && step > 0 && step <= LONGEST_STEP_MS) state.workMs += step
    state.lastAt = Math.max(state.lastAt, at)
  }
  const found: Found[] = []
  if (entry.type === 'assistant') {
    for (const block of list(message.content).map(record))
      if (block.type === 'tool_use' && CREATES_PR.test(s(record(block.input).command)) && s(block.id)) state.pending.push(s(block.id))
    const usage = record(message.usage)
    const model = s(message.model)
    if (message.usage && model && model !== '<synthetic>' && at) {
      // Each content block of one reply is a line carrying the same usage.
      const key = s(message.id) && s(entry.requestId) ? `${s(message.id)}:${s(entry.requestId)}` : undefined
      // Work goes with a reply, so a forked conversation, which copies the replies, does not count it again.
      const ms = key && key === state.lastKey ? 0 : state.workMs
      if (ms) state.workMs = 0
      state.lastKey = key ?? ''
      found.push({
        ...(key ? { key } : {}),
        ...(ms ? { worked: { provider: 'claude' as const, session: state.session, at, ms } } : {}),
        spent: {
          provider: 'claude', session: state.session, model, at, folder: state.folder, branch: state.branch,
          input: n(usage.input_tokens), output: n(usage.output_tokens), cacheRead: n(usage.cache_read_input_tokens),
          cacheWrite: n(usage.cache_creation_input_tokens), cacheWrite1h: n(record(usage.cache_creation).ephemeral_1h_input_tokens)
        }
      })
    }
  } else if (entry.type === 'user' && state.pending.length) {
    for (const block of list(message.content).map(record)) {
      const id = s(block.tool_use_id)
      if (block.type !== 'tool_result' || !state.pending.includes(id)) continue
      state.pending = state.pending.filter((p) => p !== id)
      const url = PULL.exec(JSON.stringify(block.content ?? ''))?.[0]
      if (url) found.push({ opened: { url, at, folder: state.folder, provider: 'claude', session: state.session } })
    }
  }
  return found
}

export function readCodexLine(line: string, state: ReaderState): Found[] {
  if (!worthParsing(line)) return []
  let entry: Record<string, unknown>
  try {
    entry = record(JSON.parse(line))
  } catch {
    return []
  }
  const payload = record(entry.payload)
  const at = time(entry.timestamp)
  if (entry.type === 'session_meta') {
    state.session = s(payload.id) || state.session
    state.folder = s(payload.cwd) || state.folder
    state.branch = s(record(payload.git).branch) || state.branch
    state.helperSession = !!record(payload.source).subagent
    state.helperFile ||= state.helperSession
    return []
  }
  if (entry.type === 'turn_context') {
    state.model = s(payload.model) || state.model
    state.folder = s(payload.cwd) || state.folder
    return []
  }
  if (entry.type === 'event_msg' && payload.type === 'task_started') {
    state.lastAt = at
    return []
  }
  if (entry.type === 'event_msg' && (payload.type === 'task_complete' || payload.type === 'turn_aborted')) {
    const ms = state.lastAt ? at - state.lastAt : 0
    state.lastAt = 0
    return ms > 0 && !state.helperFile ? [{ worked: { provider: 'codex', session: state.session, at, ms } }] : []
  }
  if (entry.type === 'event_msg' && payload.type === 'token_count') {
    const total = record(record(payload.info).total_token_usage)
    if (!payload.info || !state.model || !at) return []
    const now = { input: n(total.input_tokens), cached: n(total.cached_input_tokens), write: n(total.cache_write_input_tokens), output: n(total.output_tokens) }
    const before = state.total ?? { input: 0, cached: 0, write: 0, output: 0 }
    state.total = now
    // The same total is reported again after a rate limit check. A smaller one starts a new count.
    const restarted = now.input < before.input || now.output < before.output
    const base = restarted ? { input: 0, cached: 0, write: 0, output: 0 } : before
    const delta = { input: now.input - base.input, cached: now.cached - base.cached, write: now.write - base.write, output: now.output - base.output }
    if (delta.input <= 0 && delta.output <= 0) return []
    return [{
      spent: {
        provider: 'codex', session: state.session, model: state.model, at, folder: state.folder, branch: state.branch,
        // OpenAI counts cached tokens inside the input.
        input: Math.max(0, delta.input - Math.max(0, delta.cached) - Math.max(0, delta.write)),
        output: Math.max(0, delta.output), cacheRead: Math.max(0, delta.cached), cacheWrite: Math.max(0, delta.write), cacheWrite1h: 0,
        ...(state.helperSession ? { helper: true } : {})
      }
    }]
  }
  if (entry.type === 'response_item') {
    const id = s(payload.call_id)
    if ((payload.type === 'function_call' || payload.type === 'custom_tool_call') && id) {
      if (CREATES_PR.test(s(payload.arguments) + s(payload.input))) state.pending.push(id)
    } else if ((payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') && state.pending.includes(id)) {
      state.pending = state.pending.filter((p) => p !== id)
      const url = PULL.exec(JSON.stringify(payload.output ?? ''))?.[0]
      if (url) return [{ opened: { url, at, folder: state.folder, provider: 'codex', session: state.session } }]
    }
  }
  return []
}
