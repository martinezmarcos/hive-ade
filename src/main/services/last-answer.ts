import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentId, BotAgent } from '@shared/contract'
import { tailOf } from './activity/follow'
import { isClaudePrompt, list, parse, record, s } from './activity/steps'
import type { Env } from './shell-env'
import { openCodeDatabase } from './stats/opencode'

/** An answer is at the end of its file. What tools printed after the question can be long. */
const TAIL = 4 * 1024 * 1024

const textOf = (content: unknown): string => list(content).map(record).filter((part) => part.type === 'text').map((part) => s(part.text)).join('\n').trim()

/** Null while the turn goes on: what it says between two tools is not its answer. */
export function claudeAnswer(lines: string[]): string | null {
  let answer: string | null = null
  for (const line of lines) {
    const entry = parse(line)
    if (entry.isSidechain === true) continue
    const message = record(entry.message)
    if (entry.type === 'assistant') {
      const text = textOf(message.content)
      if (list(message.content).some((part) => record(part).type === 'tool_use')) answer = null
      else if (text) answer = text
    } else if (isClaudePrompt(entry)) answer = null
  }
  return answer
}

export function codexAnswer(lines: string[]): string | null {
  let answer: string | null = null
  for (const line of lines) {
    if (!/"(?:task_started|task_complete|turn_aborted)"/.test(line)) continue
    const payload = record(parse(line).payload)
    if (payload.type === 'task_complete') answer = s(payload.last_agent_message).trim() || null
    else if (payload.type === 'task_started' || payload.type === 'turn_aborted') answer = null
  }
  return answer
}

async function openCodeSession(path: string, session: string): Promise<boolean> {
  if (!existsSync(path)) return false
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return !!db.prepare('select 1 from session_message where session_id = ? limit 1').get(session)
  } finally {
    db.close()
  }
}

async function openCodeAnswer(path: string, session: string): Promise<string | null> {
  if (!existsSync(path)) return null
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const last = db.prepare(`select id, type, data from session_message where session_id = ? and type in ('user', 'assistant') order by seq desc limit 1`).get(session) as { id: string; type: string; data: string } | undefined
    if (last?.type !== 'assistant') return null
    const data = parse(last.data)
    if (data.finish !== 'stop') return null
    const parts = db.prepare('select data from session_part where message_id = ? order by ordinal').all(last.id) as { data: string }[]
    // Older messages have their parts inside.
    return textOf(parts.length ? parts.map((part) => parse(part.data)) : data.content) || null
  } finally {
    db.close()
  }
}

async function claudeFile(root: string, session: string): Promise<string | null> {
  const projects = join(root, 'projects')
  for (const folder of await readdir(projects).catch(() => [])) {
    const path = join(projects, folder, `${session}.jsonl`)
    if (existsSync(path)) return path
  }
  return null
}
async function codexFile(root: string, session: string): Promise<string | null> {
  const sessions = join(root, 'sessions')
  const name = (await readdir(sessions, { recursive: true }).catch(() => [])).find((path) => path.endsWith(`-${session}.jsonl`))
  return name ? join(sessions, name) : null
}

/** Whether there is a conversation to go on with. One where nobody wrote leaves no file. */
export async function hasConversation(id: BotAgent, session: string, env: Env): Promise<boolean> {
  if (!/^[\w-]+$/.test(session)) return false
  const home = env['HOME'] || homedir()
  if (id === 'opencode') return openCodeSession(openCodeDatabase(home, env), session)
  return (await (id === 'claude' ? claudeFile(env['CLAUDE_CONFIG_DIR'] || join(home, '.claude'), session) : codexFile(env['CODEX_HOME'] || join(home, '.codex'), session))) !== null
}

/** Agents whose conversations Hive can read. */
export const keepsAnswers = (id: AgentId): boolean => id !== 'antigravity'

/** What an agent said at the end of its last turn, from the conversation it writes to disk. `env` is the one it runs with. */
export async function lastAnswer(id: AgentId, session: string, env: Env): Promise<string | null> {
  if (!/^[\w-]+$/.test(session)) return null
  const home = env['HOME'] || homedir()
  if (id === 'opencode') return openCodeAnswer(openCodeDatabase(home, env), session)
  const path = id === 'claude' ? await claudeFile(env['CLAUDE_CONFIG_DIR'] || join(home, '.claude'), session)
    : id === 'codex' ? await codexFile(env['CODEX_HOME'] || join(home, '.codex'), session) : null
  if (!path) return null
  const lines = (await tailOf(path, TAIL)).text.split('\n')
  return id === 'claude' ? claudeAnswer(lines) : codexAnswer(lines)
}
