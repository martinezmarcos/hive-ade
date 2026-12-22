import { existsSync } from 'node:fs'
import type { OpenBotChat, OpenBotMessage } from '@shared/contract'
import { list, parse, record, s } from '../activity/steps'

type Row = Record<string, unknown>

/** What OpenBot writes by itself and only means something in its own window is left out. */
const NOTES = ['no-answer-notice', 'model-switch']
/** A file is named in the text as @[name](attachment:id). It only opens in OpenBot. */
const MENTION = /@\[([^\]\n]+)\]\(attachment:[^)\s]*\)/g

function readMessage({ author, item_type, message_json }: Row, nameOf: (agentId: string) => string): OpenBotMessage[] {
  const message = parse(s(message_json))
  const type = s(item_type)
  const text = s(message.text).replace(MENTION, '@$1 ').trim()
  const files = list(message.attachments).map((file) => s(record(file).name)).filter(Boolean)
  const at = Date.parse(s(message.createdAt)) || 0
  const said = { id: s(message.id), text, at, by: null, progress: false, files, status: 'sent' as const }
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
  if (author === 'system') return NOTES.includes(type) ? [{ ...said, from: 'note' }] : []
  // The other types are instructions OpenBot gives in the name of the user, who never wrote them.
  if (author === 'user' && type && type !== 'routine') return []
  if (author !== 'user' && author !== 'agent') return []
  const delivery = s(record(message.delivery).status)
  return [{
    ...said, from: 'user',
    by: author === 'agent' ? nameOf(s(message.senderAgentId)) : type === 'routine' ? s(record(message.routine).name) || 'Routine' : null,
    status: delivery === 'failed' ? 'failed' : delivery && !s(message.turnId) && !['completed', 'interrupted', 'cancelled'].includes(delivery) ? 'queued' : 'sent'
  }]
}

/** Null when the agent is gone. */
export async function readChat(path: string, agentId: string, limit: number): Promise<OpenBotChat | null> {
  if (!existsSync(path)) return null
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const names = new Map((db.prepare('select agent_id, agent_json from projection_agents').all() as Row[]).map((row) => [s(row.agent_id), parse(s(row.agent_json))]))
    const agent = names.get(agentId)
    if (!agent) return null
    const messages: OpenBotMessage[] = []
    // Read one by one, as those left out do not count and each may be long.
    for (const row of db.prepare('select author, item_type, message_json from projection_thread_messages where thread_id = ? order by ordinal desc').iterate(s(agent.threadId)) as Iterable<Row>) {
      messages.push(...readMessage(row, (id) => s(names.get(id)?.name) || 'Another agent').reverse())
      if (messages.length > limit) break
    }
    return { messages: messages.slice(0, limit).reverse(), more: messages.length > limit }
  } finally {
    db.close()
  }
}
