import type { AgentQuestion, AgentStep, StepLine } from '@shared/contract'

/** What one conversation file says about the turn it is in. Older turns are dropped as a new one starts. */
export type Turn = {
  steps: AgentStep[]
  /** What the agent itself listed as still to do. Empty when it made no list. */
  next: string[]
  question: AgentQuestion | null
  /** Why the turn ended badly, in the agent's own words. */
  failure: string | null
  /** Codex says when a turn begins and ends. Claude Code says it elsewhere. */
  active: boolean
  /** Codex calls that will be told again when they end. */
  pending?: Set<string>
  /** Claude Code's task list, by its own ids. It outlives the turn. */
  tasks?: Map<string, { subject: string; status: string }>
}

export const newTurn = (): Turn => ({ steps: [], next: [], question: null, failure: null, active: false })

/** Enough to follow along. `fullLog` has the rest. */
export const VISIBLE_LINES = 6
const MAX_LINE = 400
const MAX_LOG_LINES = 5_000
/** A turn can take thousands of steps, and the card shows the recent ones. */
const MAX_STEPS = 60

export const s = (value: unknown): string => (typeof value === 'string' ? value : '')
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
export const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
export const parse = (line: string): Record<string, unknown> => {
  try {
    return record(JSON.parse(line))
  } catch {
    return {}
  }
}

// Colors, cursor moves and window titles mean nothing outside a terminal.
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g
const clean = (text: string): string => text.replace(ESCAPES, '').replace(/[\p{Cc}]/gu, (c) => (c === '\t' ? '  ' : ''))

/** A progress bar rewrites its line with a carriage return, so only what it ended as is kept. */
export const textLines = (text: string): StepLine[] =>
  text.split(/\r?\n/).map((line) => clean(line.split('\r').at(-1)!).slice(0, MAX_LINE)).filter((line) => line.trim()).map((line) => ({ kind: 'text', text: line }))

export const diffLines = (lines: string[]): StepLine[] =>
  lines.filter((line) => !/^(\+\+\+|---|@@|\\)/.test(line) && line.trim())
    .map((line) => ({ kind: line.startsWith('+') ? 'add' : line.startsWith('-') ? 'remove' : 'text', text: clean(line).slice(0, MAX_LINE) }))

const firstLine = (text: string): string => clean(text.trim().split('\n')[0] ?? '').slice(0, 120)
export const fileName = (path: string): string => path.split(/[\\/]/).at(-1) || path

export function putStep(turn: Turn, step: AgentStep, lines: StepLine[], full: boolean): void {
  step.lines = full ? lines.slice(-MAX_LOG_LINES) : lines.slice(-VISIBLE_LINES)
  step.more = lines.length > step.lines.length
  const at = turn.steps.findIndex((known) => known.id === step.id)
  if (at >= 0) turn.steps[at] = step
  else turn.steps.push(step)
  if (!full && turn.steps.length > MAX_STEPS) turn.steps.shift()
}

const listNext = (turn: Turn): void => {
  turn.next = [...(turn.tasks?.values() ?? [])].filter((task) => task.status === 'pending').map((task) => task.subject)
}

const resetTurn = (turn: Turn): void => {
  Object.assign(turn, newTurn(), { pending: new Set() })
  listNext(turn)
}

function claudeTitle(name: string, input: Record<string, unknown>): string {
  const file = fileName(s(input.file_path) || s(input.notebook_path))
  if (s(input.description)) return firstLine(s(input.description))
  if (name === 'Bash') return firstLine(s(input.command))
  if (name === 'Read') return `Read ${file}`
  if (name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') return `Edit ${file}`
  if (name === 'Write') return `Write ${file}`
  if (name === 'Grep' || name === 'Glob') return `Search ${firstLine(s(input.pattern))}`
  if (name === 'WebSearch' || name === 'ToolSearch') return `Search ${firstLine(s(input.query))}`
  if (name === 'WebFetch') return `Open ${firstLine(s(input.url))}`
  if (name === 'Skill') return `Use ${firstLine(s(input.skill))}`
  if (name === 'AskUserQuestion') return firstLine(s(record(list(input.questions)[0]).question)) || 'Ask a question'
  // mcp__server__some_tool
  const words = name.split('__').at(-1)!.replace(/[_-]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function claudeInput(name: string, input: Record<string, unknown>, full: boolean): StepLine[] {
  if (name === 'Bash') return textLines(s(input.command)).map((line, i) => (i ? line : { ...line, text: `$ ${line.text}` })).slice(0, full ? undefined : VISIBLE_LINES)
  if (name === 'Edit') return [
    ...textLines(s(input.old_string)).map((line) => ({ kind: 'remove' as const, text: `- ${line.text}` })),
    ...textLines(s(input.new_string)).map((line) => ({ kind: 'add' as const, text: `+ ${line.text}` }))
  ]
  if (name === 'Write') return textLines(s(input.content)).map((line) => ({ kind: 'add', text: `+ ${line.text}` }))
  return []
}

const contentText = (content: unknown): string =>
  s(content) || list(content).map((block) => s(record(block).text)).filter(Boolean).join('\n')

function claudeQuestion(id: string, input: Record<string, unknown>): AgentQuestion | null {
  const questions = list(input.questions).map(record)
  const first = questions[0]
  if (!first || !s(first.question)) return null
  const options = list(first.options).map(record).map((option) => ({ label: s(option.label), description: s(option.description) })).filter((option) => option.label)
  // Several questions, or several answers, take more than one key in the agent's own menu.
  return { id, text: s(first.question), options, answerable: questions.length === 1 && first.multiSelect !== true && options.length > 0 && options.length <= 9 }
}

/** Claude Code writes these as if the user had typed them. */
const NOT_A_PROMPT = /^\s*<(task-notification|local-command|command-name|command-message|system-reminder|bash-)/

/** Something the user asked, and not the result of a tool or a note of Claude Code itself. */
export function isClaudePrompt(entry: Record<string, unknown>): boolean {
  if (entry.type !== 'user' || entry.isMeta === true || entry.isCompactSummary === true) return false
  const { content } = record(entry.message)
  return !list(content).some((block) => record(block).type === 'tool_result') && !NOT_A_PROMPT.test(contentText(content))
}

/** Reads one line of a Claude Code conversation. `full` keeps all the output, for the log of one step. */
export function readClaudeStep(line: string, turn: Turn, full = false): void {
  if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return
  const entry = parse(line)
  const at = Date.parse(s(entry.timestamp))
  if (!Number.isFinite(at)) return
  const message = record(entry.message)
  const blocks = list(message.content).map(record)

  if (entry.type === 'assistant') {
    if (entry.isApiErrorMessage === true) turn.failure = firstLine(contentText(message.content)) || null
    for (const block of blocks) {
      const id = s(block.id)
      if (block.type !== 'tool_use' || !id) continue
      const name = s(block.name)
      const input = record(block.input)
      turn.failure = null
      if (name === 'TodoWrite') {
        turn.next = list(input.todos).map(record).filter((todo) => todo.status === 'pending').map((todo) => firstLine(s(todo.content))).filter(Boolean)
        continue
      }
      // Keeping the list is not work of its own. A new task gets its id with the result.
      if (name === 'TaskCreate' || name === 'TaskList' || name === 'TaskGet') continue
      if (name === 'TaskUpdate') {
        const task = turn.tasks?.get(s(input.taskId))
        if (input.status === 'deleted') turn.tasks?.delete(s(input.taskId))
        else if (task) Object.assign(task, { status: s(input.status) || task.status, subject: firstLine(s(input.subject)) || task.subject })
        listNext(turn)
        continue
      }
      if (name === 'AskUserQuestion') turn.question = claudeQuestion(id, input)
      putStep(turn, { id, title: claudeTitle(name, input) || name, status: 'working', startedAt: at, endedAt: null, lines: [], more: false }, claudeInput(name, input, full), full)
    }
    return
  }

  if (entry.type !== 'user') return
  const results = blocks.filter((block) => block.type === 'tool_result')
  if (!results.length) {
    const text = contentText(message.content)
    if (text.startsWith('[Request interrupted')) {
      for (const step of turn.steps) if (step.status === 'working') Object.assign(step, { status: 'stopped', endedAt: at })
      turn.question = null
    } else if (isClaudePrompt(entry)) resetTurn(turn)
    return
  }
  for (const block of results) {
    const id = s(block.tool_use_id)
    if (turn.question?.id === id) turn.question = null
    const result = record(entry.toolUseResult)
    const created = record(result.task)
    const step = turn.steps.find((known) => known.id === id)
    if (!step && s(created.id) && s(created.subject) && !turn.tasks?.has(s(created.id))) {
      (turn.tasks ??= new Map()).set(s(created.id), { subject: firstLine(s(created.subject)), status: s(created.status) || 'pending' })
      listNext(turn)
    }
    if (!step) continue
    const patch = list(result.structuredPatch).flatMap((hunk) => list(record(hunk).lines).map(s))
    const output = textLines(contentText(block.content))
    // The command stays on top of what it printed. For an edit, the patch says more than "file updated".
    const command = step.lines.filter((shown) => shown.text.startsWith('$ ')).slice(0, 1)
    const lines = block.is_error === true ? output : patch.length ? diffLines(patch) : [...command, ...output]
    const status = block.is_error === true ? 'failed' : 'done'
    putStep(turn, { ...step, status, endedAt: at }, lines.length ? lines : step.lines, full)
  }
}

/** Codex writes a small program for each call. The command inside is what a person would recognize. */
function codexCommand(input: string): string {
  const quoted = /\bcmd:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/.exec(input)?.[1]
  return quoted ? quoted.slice(1, -1).replace(/\\n/g, '\n').replace(/\\(["'`\\])/g, '$1') : ''
}

/** These come back as an item of their own once they end, with their output and their real times. */
const REPORTED_LATER = /\btools\.(exec_command|apply_patch|view_image)\b/

/** Reads one line of a Codex conversation. */
export function readCodexStep(line: string, turn: Turn, full = false): void {
  if (!/"(?:task_started|task_complete|turn_aborted|item_completed|custom_tool_call|custom_tool_call_output)"/.test(line)) return
  const entry = parse(line)
  const payload = record(entry.payload)
  const at = Date.parse(s(entry.timestamp))
  if (!Number.isFinite(at)) return
  const ms = (value: unknown) => (typeof value === 'number' ? value : at)

  if (payload.type === 'task_started') {
    resetTurn(turn)
    turn.active = true
  } else if (payload.type === 'task_complete' || payload.type === 'turn_aborted') {
    turn.active = false
    for (const step of turn.steps) if (step.status === 'working') Object.assign(step, { status: payload.type === 'turn_aborted' ? 'stopped' : 'done', endedAt: at })
  } else if (payload.type === 'custom_tool_call') {
    const input = s(payload.input)
    const command = codexCommand(input)
    const tool = /\btools\.(\w+)/.exec(input)?.[1]?.split('__').at(-1)?.replace(/_+/g, ' ')
    const title = firstLine(command) || (tool === 'apply patch' ? 'Edit files' : tool ? tool.charAt(0).toUpperCase() + tool.slice(1) : '')
    if (!s(payload.call_id) || !title) return
    const shown = textLines(command).map((l, i) => (i ? l : { ...l, text: `$ ${l.text}` }))
    putStep(turn, { id: s(payload.call_id), title, status: 'working', startedAt: at, endedAt: null, lines: [], more: false }, shown, full)
    // Marked until it ends, so the copy that comes back does not show twice.
    if (REPORTED_LATER.test(input)) (turn.pending ??= new Set()).add(s(payload.call_id))
  } else if (payload.type === 'custom_tool_call_output') {
    const id = s(payload.call_id)
    if (turn.pending?.delete(id)) turn.steps = turn.steps.filter((step) => step.id !== id)
    else {
      const step = turn.steps.find((known) => known.id === id)
      if (step) putStep(turn, { ...step, status: 'done', endedAt: at }, step.lines, full)
    }
  } else if (payload.type === 'item_completed') {
    const item = record(payload.item)
    const times = { startedAt: ms(payload.started_at_ms), endedAt: ms(payload.completed_at_ms) }
    const status = item.status === 'completed' ? 'done' as const : 'failed' as const
    if (item.type === 'CommandExecution') {
      const parts = list(item.command).map(s)
      const command = /^-\w*c$/.test(parts[1] ?? '') ? parts[2] ?? '' : parts.join(' ')
      const output = textLines(s(item.aggregated_output))
      putStep(turn, { id: s(item.id), title: firstLine(command), status, ...times, lines: [], more: false }, [{ kind: 'text', text: `$ ${firstLine(command)}` }, ...output], full)
    } else if (item.type === 'FileChange') {
      const changes = Object.entries(record(item.changes)).map(([path, change]) => ({ path, ...record(change) } as { path: string; type?: unknown; unified_diff?: unknown; content?: unknown }))
      if (!changes.length) return
      const lines = changes.flatMap((change) => change.type === 'update' ? diffLines(s(change.unified_diff).split('\n'))
        : textLines(s(change.content)).map((l) => change.type === 'delete' ? { kind: 'remove' as const, text: `- ${l.text}` } : { kind: 'add' as const, text: `+ ${l.text}` }))
      const verb = changes.every((change) => change.type === 'add') ? 'Write' : changes.every((change) => change.type === 'delete') ? 'Delete' : 'Edit'
      const title = `${verb} ${fileName(changes[0]!.path)}${changes.length > 1 ? ` and ${changes.length - 1} more` : ''}`
      putStep(turn, { id: s(item.id), title, status, ...times, lines: [], more: false }, lines, full)
    }
  }
}
