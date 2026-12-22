import { existsSync } from 'node:fs'
import type { OpenBotAvatar, OpenBotRoutine, OpenBotRun } from '@shared/contract'
import { list, parse, record, s } from '../activity/steps'
import { avatarOf } from './avatar'

/** What older turns say is not on any screen. */
const RECENT_MS = 7 * 86_400_000
const ENDED = ['completed', 'failed', 'interrupted', 'cancelled']

export type BotTurn = {
  id: string
  /** Whatever is not a known end is still going on. */
  status: 'running' | 'completed' | 'failed' | 'interrupted'
  startedAt: number
  endedAt: number | null
  task: string
  routineId: string | null
  /** Asked for something that nobody gave yet. */
  waiting: boolean
  question: string | null
  error: string | null
  /** The conversation the provider's own CLI keeps. */
  session: { provider: string; id: string } | null
  /** What OpenBot itself noted, for providers whose files Hive does not read. */
  notes: { id: string; title: string; text: string; startedAt: number; endedAt: number | null }[]
}
export type Bot = { id: string; name: string; role: string; avatar: OpenBotAvatar; provider: string; workspace: string; notifications: boolean; chatVersion: number; threadId: string; /** Places in the chat of what was not read in OpenBot. */ unread: number[]; turn: BotTurn | null }
export type BotData = { bots: Bot[]; routines: OpenBotRoutine[] }

type Row = Record<string, unknown>
const time = (value: unknown): number => Date.parse(s(value)) || 0
const firstLine = (text: string): string => text.trim().split('\n')[0]!.slice(0, 200)
const DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
const RUNS: OpenBotRun['status'][] = ['queued', 'running', 'needs-attention', 'succeeded', 'failed', 'interrupted', 'cancelled']

/** Null for a status Hive does not know. */
export function readRun(row: Row): OpenBotRun | null {
  const status = RUNS.find((known) => known === row.status)
  return status ? {
    status, startedAt: time(row.created_at), error: s(row.error) || null,
    endedAt: ['queued', 'running', 'needs-attention'].includes(status) ? null : time(row.updated_at) || null
  } : null
}

export function scheduleText(value: unknown): string {
  const schedule = record(value)
  const at = s(schedule.time)
  const two = (n: unknown) => String(n).padStart(2, '0')
  switch (schedule.kind) {
    case 'hourly': return `Every hour at :${two(schedule.minute ?? 0)}`
    case 'daily': return `Every day at ${at}`
    case 'weekdays': return `Weekdays at ${at}`
    case 'weekly': return `${DAYS[Number(schedule.weekday)] ?? 'Weekly'} at ${at}`
    case 'monthly': return `Day ${Number(schedule.day)} of the month at ${at}`
    case 'interval': return `Every ${Number(schedule.amount)} ${s(schedule.unit)}`.trim()
    case 'custom': return `Cron ${s(schedule.expression)}`
    case 'once': return `Once, on ${s(schedule.date)} at ${at}`
    default: return 'Custom schedule'
  }
}

/**
 * Reads the database of OpenBot. It is not an API, so another version may have other tables: then
 * this throws. Opened for each read and never kept, so it cannot get in the way of OpenBot.
 */
export async function readOpenBot(path: string, now: number): Promise<BotData | null> {
  if (!existsSync(path)) return null
  // Loaded here, so a system without it only loses OpenBot.
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const all = (sql: string, ...values: string[]): Row[] => db.prepare(sql).all(...values) as Row[]
    const latest = new Map<string, Row>()
    for (const row of all(
      `select h.agent_id, u.turn_id, u.thread_id, u.status, u.started_at, u.completed_at, p.provider, p.external_session_id
       from projection_turns u join projection_threads h on h.thread_id = u.thread_id
       left join projection_provider_sessions p on p.id = u.provider_session_id
       where u.started_at > ? or u.status not in ('completed', 'failed', 'interrupted', 'cancelled') order by u.started_at`,
      new Date(now - RECENT_MS).toISOString()
    )) {
      const before = latest.get(s(row.agent_id))
      // An agent may have several conversations. The one still going on says more than a later one that ended.
      if (!before || ENDED.includes(s(before.status)) || !ENDED.includes(s(row.status))) latest.set(s(row.agent_id), row)
    }
    const runs = all('select run_id, routine_id, delivery_id, status, error, created_at, updated_at from projection_routine_runs order by created_at')
    const deliveries = db.prepare('select delivery_id, error from projection_deliveries where turn_id = ?')
    const messages = db.prepare('select author, item_type, message_json from projection_thread_messages where thread_id = ? and turn_id = ? order by ordinal')
    const requests = db.prepare(`select activity_type, payload_json from projection_thread_activities where thread_id = ? and turn_id = ? and activity_type like '%.re%'`)

    const readTurn = (row: Row): BotTurn => {
      const id = s(row.turn_id)
      const thread = s(row.thread_id)
      const sent = deliveries.all(id) as Row[]
      const open = new Set<string>()
      for (const { activity_type, payload_json } of requests.all(thread, id) as Row[]) {
        const request = s(parse(s(payload_json)).requestId)
        if (request && s(activity_type).endsWith('.requested')) open.add(request)
        if (request && s(activity_type).endsWith('.resolved')) open.delete(request)
      }
      const turn: BotTurn = {
        id, status: ENDED.includes(s(row.status)) ? (row.status === 'cancelled' ? 'interrupted' : (s(row.status) as BotTurn['status'])) : 'running',
        startedAt: time(row.started_at), endedAt: time(row.completed_at) || null, task: '',
        routineId: s(runs.find((run) => run.delivery_id && sent.some((d) => d.delivery_id === run.delivery_id))?.routine_id) || null,
        waiting: false, question: null, error: s(sent.find((d) => d.error)?.error) || null,
        session: s(row.external_session_id) ? { provider: s(row.provider), id: s(row.external_session_id) } : null, notes: []
      }
      turn.waiting = turn.status === 'running' && open.size > 0
      for (const { author, item_type, message_json } of messages.all(thread, id) as Row[]) {
        const message = parse(s(message_json))
        const at = time(message.createdAt)
        if (author === 'user') turn.task ||= firstLine(s(message.text))
        const prompt = record(message.questionPrompt)
        if (turn.waiting && open.has(s(prompt.requestId))) {
          const first = record(list(prompt.questions)[0])
          turn.question = first.isSecret === true ? null : s(first.question) || null
        }
        if (author !== 'assistant') continue
        if (item_type === 'commentary' && s(message.text)) turn.notes.push({ id: s(message.id), title: firstLine(s(message.text)), text: s(message.text), startedAt: at, endedAt: null })
        // Once a turn ends, OpenBot sums up the tools it used.
        const tools = list(record(message.trace).steps).map(record).filter((step) => step.kind === 'tool' && s(step.text))
        if (tools.length) turn.notes = tools.map((step) => ({ id: s(step.id), title: firstLine(s(step.text)), text: s(step.text), startedAt: time(step.startedAt), endedAt: time(step.endedAt) || null }))
      }
      return turn
    }

    // It goes up with every message of the thread, also when one only changes.
    const versions = new Map(all('select thread_id, last_event_sequence from projection_threads').map((row) => [s(row.thread_id), Number(row.last_event_sequence)]))
    // Older versions do not have it.
    const reads = all(`select 1 from sqlite_master where name = 'projection_thread_reads'`).length
      ? db.prepare('select max(m.ordinal) as ordinal from projection_thread_reads r join projection_thread_messages m on m.thread_id = r.thread_id and m.message_id = r.through_message_id where r.thread_id = ?')
      : null
    const later = db.prepare(`select ordinal from projection_thread_messages where thread_id = ? and ordinal > ? and author = 'assistant' and coalesce(item_type, '') not in ('commentary', 'subagents') order by ordinal`)
    const unread = (thread: string): number[] => {
      // It keeps one mark for each account that ever used it here, and all of them are the user.
      const read = (reads?.get(thread) as Row | undefined)?.ordinal
      // Never opened says nothing: OpenBot makes agents that nobody has to look at.
      return typeof read === 'number' ? (later.all(thread, read) as Row[]).map((row) => Number(row.ordinal)) : []
    }
    const bots = all('select agent_id, agent_json from projection_agents order by sort_order').map((row): Bot => {
      const agent = parse(s(row.agent_json))
      const last = latest.get(s(row.agent_id))
      return {
        id: s(row.agent_id), name: s(agent.name) || 'Agent', role: firstLine(s(agent.title)), avatar: avatarOf(s(agent.avatarSeed) || s(row.agent_id), agent.avatarHue, agent.avatarColor), provider: s(agent.provider), workspace: s(agent.workspacePath),
        notifications: agent.notifications !== false, chatVersion: versions.get(s(agent.threadId)) ?? 0, threadId: s(agent.threadId), unread: unread(s(agent.threadId)), turn: last ? readTurn(last) : null
      }
    })
    const routines = all(
      `select r.routine_id, r.agent_id, r.name, r.active, r.timezone, t.schedule_json, t.next_run_at
       from projection_agent_routines r left join projection_routine_triggers t on t.routine_id = r.routine_id order by r.created_at`
    ).map((row): OpenBotRoutine => {
      const run = runs.findLast((known) => known.routine_id === row.routine_id)
      return {
        id: s(row.routine_id), name: s(row.name), agentId: s(row.agent_id), agentName: bots.find((bot) => bot.id === row.agent_id)?.name ?? 'Agent',
        active: row.active === 1, schedule: row.schedule_json ? scheduleText(parse(s(row.schedule_json))) : 'No schedule', timezone: s(row.timezone),
        nextRunAt: row.active === 1 ? time(row.next_run_at) || null : null,
        lastRun: run ? readRun(run) : null
      }
    })
    return { bots, routines }
  } finally {
    db.close()
  }
}
