import { existsSync } from 'node:fs'
import type { OpenBotChat, OpenBotDelivery, OpenBotMessage } from '@shared/contract'
import { list, parse, record, s } from '../activity/steps'
import { readRun } from './database'

type Row = Record<string, unknown>

/** What OpenBot writes by itself and only means something in its own window is left out. */
const NOTES = /^(no-answer-notice|model-switch)(:|$)/
/** A file is named in the text as @[name](attachment:id). It only opens in OpenBot. */
const MENTION = /@\[([^\]\n]+)\]\(attachment:[^)\s]*\)/g

type Run = OpenBotMessage['run']
/** `routine-run-event:<status>:<routine>:<run>`. OpenBot adds one each time a run changes. */
const RUN_EVENT = /^routine-run-event:[^:]+:[^:]+:([^:]+)$/

type Known = { nameOf: (agentId: string) => string; runOf: (runId: string) => Run; errorOf: (deliveryId: string) => string | null }

function readMessage({ author, item_type, message_json }: Row, { nameOf, runOf, errorOf }: Known): OpenBotMessage[] {
  const message = parse(s(message_json))
  const type = s(item_type)
  const text = s(message.text).replace(MENTION, '@$1 ').trim()
  const files = list(message.attachments).map((file) => s(record(file).name)).filter(Boolean)
  const at = Date.parse(s(message.createdAt)) || 0
  const said = { id: s(message.id), text, at, by: null, progress: false, files, status: 'sent' as const, agentId: null, error: null, deliveryId: null, run: null }
  if (author === 'assistant' && type === 'question_prompt') {
    const prompt = record(message.questionPrompt)
    const questions = list(prompt.questions).map(record)
    const responses = record(record(prompt.resolution).responses)
    // What was typed for a secret is never shown, wherever OpenBot kept it.
    const answers = questions.filter((q) => q.isSecret !== true).map((q) => list(record(responses[s(q.id)]).answers).map(s).filter(Boolean).join(', ')).filter(Boolean)
    const asked = questions.map((q) => (q.isSecret === true ? 'It asked for something secret.' : s(q.question))).filter(Boolean).join('\n\n')
    return [
      ...(asked ? [{ ...said, from: 'agent' as const, text: asked }] : []),
      ...(answers.length ? [{ ...said, id: `${said.id}:answer`, from: 'user' as const, text: answers.join('\n'), files: [] }] : [])
    ]
  }
  if (!text && !files.length) return []
  if (author === 'assistant') return type === 'subagents' ? [] : [{ ...said, from: 'agent', progress: type === 'commentary' }]
  if (author === 'system' && type === 'context-reset') return [{ ...said, from: 'new-chat' }]
  if (author === 'system') return NOTES.test(type) ? [{ ...said, from: 'note' }] : []
  // The other types are instructions OpenBot gives in the name of the user, who never wrote them.
  if (author === 'user' && type && type !== 'routine') return []
  if (author !== 'user' && author !== 'agent') return []
  const delivery = s(record(message.delivery).status)
  const deliveryId = s(record(message.delivery).id) || null
  return [{
    ...said, from: 'user', deliveryId, agentId: author === 'agent' ? s(message.senderAgentId) || null : null,
    error: delivery === 'failed' && deliveryId ? errorOf(deliveryId) : null,
    run: type === 'routine' ? runOf(s(record(message.routine).runId)) : null,
    by: author === 'agent' ? nameOf(s(message.senderAgentId)) : type === 'routine' ? s(record(message.routine).name) || 'Routine' : null,
    status: delivery === 'failed' ? 'failed' : delivery && !s(message.turnId) && !['completed', 'interrupted', 'cancelled'].includes(delivery) ? 'queued' : 'sent'
  }]
}

/** Null when the agent is gone, or the thread is not one of its own. */
export async function readChat(path: string, agentId: string, limit: number, thread: string | null = null): Promise<OpenBotChat | null> {
  if (!existsSync(path)) return null
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const names = new Map((db.prepare('select agent_id, agent_json from projection_agents').all() as Row[]).map((row) => [s(row.agent_id), parse(s(row.agent_json))]))
    const agent = names.get(agentId)
    if (!agent) return null
    if (thread && !db.prepare('select 1 from projection_agent_threads where thread_id = ? and agent_id = ?').get(thread, agentId)) return null
    const threadId = thread ?? s(agent.threadId)
    const runs = new Map((db.prepare('select run_id, routine_id, routine_name, status, error, created_at, updated_at from projection_routine_runs where agent_id = ?').all(agentId) as Row[]).flatMap((row) => {
      const run = readRun(row)
      return run ? [[s(row.run_id), { ...run, id: s(row.run_id), routineId: s(row.routine_id), routine: s(row.routine_name) || 'Routine' }] as const] : []
    }))
    const failure = db.prepare('select error from projection_deliveries where delivery_id = ?')
    const known: Known = {
      nameOf: (id) => s(names.get(id)?.name) || 'Another agent', runOf: (id) => runs.get(id) ?? null,
      errorOf: (id) => s((failure.get(id) as Row | undefined)?.error) || null
    }
    // A run that was asked for in this chat shows on what it was asked. The others get a line of their own.
    const shown = new Set((db.prepare(`select json_extract(message_json, '$.routine.runId') as run_id from projection_thread_messages where thread_id = ? and item_type = 'routine'`).all(threadId) as Row[]).map((row) => s(row.run_id)))
    const messages: OpenBotMessage[] = []
    // Before the messages: one that arrives meanwhile is then unread, and not lost.
    const readMark = Number((db.prepare('select max(ordinal) as ordinal from projection_thread_messages where thread_id = ?').get(threadId) as Row).ordinal ?? 0)
    // Read one by one, as those left out do not count and each may be long.
    for (const row of db.prepare('select author, item_type, message_json from projection_thread_messages where thread_id = ? order by ordinal desc').iterate(threadId) as Iterable<Row>) {
      const runId = RUN_EVENT.exec(s(row.item_type))?.[1]
      const run = runId && !shown.has(runId) ? runs.get(runId) : null
      if (run) {
        shown.add(run.id)
        const message = parse(s(row.message_json))
        // Named by the run, so it stays the same line when the run goes on.
        messages.push({ id: `run:${run.id}`, from: 'note', text: '', at: Date.parse(s(message.createdAt)) || 0, by: null, progress: false, files: [], status: 'sent', agentId: null, error: null, deliveryId: null, run })
      } else messages.push(...readMessage(row, known).reverse())
      if (messages.length > limit) break
    }
    return { messages: messages.slice(0, limit).reverse(), more: messages.length > limit, readMark }
  } finally {
    db.close()
  }
}

const DELIVERIES: Record<string, OpenBotDelivery['status']> = { queued: 'queued', completed: 'done', failed: 'failed', interrupted: 'stopped', cancelled: 'stopped' }

/** Null when OpenBot does not have it. */
export async function readDelivery(path: string, agentId: string, deliveryId: string): Promise<OpenBotDelivery | null> {
  if (!existsSync(path)) return null
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const row = db.prepare('select status, error from projection_deliveries where delivery_id = ? and recipient_agent_id = ?').get(deliveryId, agentId) as Row | undefined
    // Between waiting and its end it has more than one name.
    return row ? { status: DELIVERIES[s(row.status)] ?? 'running', error: s(row.error) || null } : null
  } finally {
    db.close()
  }
}

/** Null when the channel is gone. */
export async function readChannel(path: string, channelId: string, limit: number): Promise<OpenBotChat | null> {
  if (!existsSync(path)) return null
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    if (!db.prepare('select 1 from projection_channels where channel_id = ?').get(channelId)) return null
    const names = new Map((db.prepare('select agent_id, agent_json from projection_agents').all() as Row[]).map((row) => [s(row.agent_id), s(parse(s(row.agent_json)).name)]))
    const known: Known = { nameOf: (id) => names.get(id) || 'Another agent', runOf: () => null, errorOf: () => null }
    const messages: OpenBotMessage[] = []
    let readMark = 0
    for (const row of db.prepare('select sequence, message_json from projection_channel_messages where channel_id = ? order by sequence desc').iterate(channelId) as Iterable<Row>) {
      readMark ||= Number(row.sequence)
      const entry = parse(s(row.message_json))
      // It was tried again, and the later one stands.
      if (entry.superseded === true) continue
      const { kind, id, name } = record(entry.author)
      const message = record(entry.message)
      const author = s(message.author)
      const agentId = kind === 'agent' ? s(id) || null : null
      const by = agentId ? names.get(agentId) || s(name) || 'Another agent' : null
      // What one agent asks of another is written there as the system.
      const read = author === 'system'
        ? readMessage({ author, item_type: 'no-answer-notice', message_json: JSON.stringify(message) }, known)
        : readMessage({ author, item_type: message.itemType, message_json: JSON.stringify(message) }, known)
      messages.push(...read.map((one) => (one.from === 'user' ? one : { ...one, agentId, by })).reverse())
      if (messages.length > limit) break
    }
    return { messages: messages.slice(0, limit).reverse(), more: messages.length > limit, readMark }
  } finally {
    db.close()
  }
}
