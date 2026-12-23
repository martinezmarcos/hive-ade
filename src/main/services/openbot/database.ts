import { existsSync } from 'node:fs'
import type { OpenBotAvatar, OpenBotChannel, OpenBotModel, OpenBotRoutine, OpenBotRun, OpenBotTask, OpenBotTaskState, OpenBotThread } from '@shared/contract'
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
export type Bot = { id: string; name: string; role: string; avatar: OpenBotAvatar; provider: string; model: string; effort: string; workspace: string; notifications: boolean; chatVersion: number; threadId: string; /** Places in the chat of what was not read in OpenBot. */ unread: number[]; turn: BotTurn | null }
/** `unread` as in `Bot`. */
export type BotChannel = Omit<OpenBotChannel, 'unread'> & { unread: number[] }
export type BotData = { bots: Bot[]; routines: OpenBotRoutine[]; channels: BotChannel[]; threads: OpenBotThread[]; models: OpenBotModel[] }
const MAX_THREADS = 100
/** Of each channel. */
const MAX_TASKS = 60
const MAX_TASK_TEXT = 4_000
const TASKS: Record<string, OpenBotTaskState> = { queued: 'queued', running: 'working', waiting: 'waiting', paused: 'paused', completed: 'done', failed: 'failed', cancelled: 'cancelled' }
/** States of an assignment in which its agent is at it. `queued` waits for the agent to be free. */
const AT_WORK = ['starting', 'running']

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
    const tables = new Set(all(`select name from sqlite_master where type = 'table'`).map((row) => s(row.name)))
    const reads = tables.has('projection_thread_reads')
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
        id: s(row.agent_id), name: s(agent.name) || 'Agent', role: firstLine(s(agent.title)), avatar: avatarOf(s(agent.avatarSeed) || s(row.agent_id), agent.avatarHue, agent.avatarColor), provider: s(agent.provider), model: s(agent.model), effort: s(agent.reasoningEffort), workspace: s(agent.workspacePath),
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
    const teamwork = tables.has('projection_channel_tasks') && tables.has('projection_channel_assignments')
    const tasksOf = (channel: string): { tasks: OpenBotTask[]; working: string[] } => {
      if (!teamwork) return { tasks: [], working: [] }
      const tries = Map.groupBy(all(
        `select a.task_id, a.assignment_json, u.started_at, u.completed_at from projection_channel_assignments a
         left join projection_deliveries d on d.delivery_id = a.delivery_id left join projection_turns u on u.turn_id = d.turn_id
         where a.channel_id = ? order by a.rowid`, channel
      ).map((row) => ({ task: s(row.task_id), one: parse(s(row.assignment_json)), startedAt: time(row.started_at) || null, endedAt: time(row.completed_at) || null })), (row) => row.task)
      const kept = new Set<string>()
      const tasks = all(`select task_json from (select rowid as at, task_json from projection_channel_tasks where channel_id = ? order by rowid desc limit ${MAX_TASKS}) order by at`, channel).flatMap((row): OpenBotTask[] => {
        const task = parse(s(row.task_json))
        const id = s(task.id)
        const parentId = s(task.parentTaskId) || null
        // Without what it is a part of, it would pass for something the user asked.
        if (!id || (parentId && !kept.has(parentId))) return []
        kept.add(id)
        const given = tries.get(id) ?? []
        const last = given.at(-1)
        const text = s(task.instruction).trim().slice(0, MAX_TASK_TEXT)
        return [{
          id, parentId, agentId: s(task.ownerAgentId), title: firstLine(text) || 'Task', text, expected: s(task.expectedResult).trim().slice(0, MAX_TASK_TEXT),
          state: TASKS[s(task.state)] ?? 'waiting', error: s(task.error).slice(0, MAX_TASK_TEXT) || null, after: list(task.dependencies).map((one) => s(one) || s(record(one).taskId)).filter(Boolean),
          startedAt: last?.startedAt ?? null, endedAt: last?.endedAt ?? null, tries: given.length
        }]
      })
      // It also depends on its own parts, once it gave them to somebody. The tree already says that.
      for (const task of tasks) task.after = task.after.filter((id) => tasks.find((one) => one.id === id)?.parentId !== task.id)
      return { tasks, working: [...new Set([...tries.values()].flat().filter(({ one }) => AT_WORK.includes(s(one.state))).map(({ one }) => s(one.agentId)))] }
    }
    const channelRead = tables.has('projection_channel_reads') ? db.prepare('select max(through_sequence) as mark from projection_channel_reads where channel_id = ?') : null
    const channelLater = channelRead && db.prepare(`select sequence from projection_channel_messages where channel_id = ? and sequence > ?
      and json_extract(message_json, '$.author.kind') = 'agent' and json_extract(message_json, '$.message.author') = 'assistant'
      and coalesce(json_extract(message_json, '$.superseded'), 0) = 0 and coalesce(json_extract(message_json, '$.message.itemType'), '') not in ('commentary', 'subagents') order by sequence`)
    const channelUnread = (channel: string): number[] => {
      const mark = (channelRead?.get(channel) as Row | undefined)?.mark
      return typeof mark === 'number' ? (channelLater!.all(channel, mark) as Row[]).map((row) => Number(row.sequence)) : []
    }
    const channels = tables.has('projection_channel_messages') ? all(
      // A message may change without a new number, and then its length does.
      `select c.channel_json, m.version, m.at from projection_channels c left join (
         select channel_id, max(sequence) + sum(length(message_json)) as version, max(json_extract(message_json, '$.message.createdAt')) as at from projection_channel_messages group by channel_id
       ) m on m.channel_id = c.channel_id`
    ).flatMap((row): BotChannel[] => {
      const channel = parse(s(row.channel_json))
      return channel.archived === true || !s(channel.id) ? [] : [{
        id: s(channel.id), name: s(channel.name) || 'Channel', about: s(channel.title), members: list(channel.members).map((member) => s(record(member).agentId)).filter(Boolean),
        leadId: s(channel.leadAgentId) || null, ...tasksOf(s(channel.id)), unread: channelUnread(s(channel.id)), at: time(row.at), chatVersion: Number(row.version ?? 0)
      }]
    }).sort((a, b) => b.at - a.at) : []
    const threads = tables.has('projection_agent_threads') ? all(
      `select t.thread_id, t.agent_id, t.title, t.outcome, t.error, h.active_turn_id, h.updated_at, h.last_event_sequence
       from projection_agent_threads t join projection_threads h on h.thread_id = t.thread_id where t.archived_at is null order by h.updated_at desc limit ${MAX_THREADS}`
    ).map((row): OpenBotThread => ({
      id: s(row.thread_id), agentId: s(row.agent_id), title: s(row.title) || 'Thread', error: s(row.error) || null, at: time(row.updated_at), chatVersion: Number(row.last_event_sequence),
      state: s(row.active_turn_id) ? 'working' : row.outcome === 'completed' ? 'done' : row.outcome === 'failed' ? 'failed' : row.outcome === 'interrupted' ? 'stopped' : 'idle'
    })) : []
    const used = tables.has('agent_usage_records') ? all('select provider, model from agent_usage_records group by provider, model order by max(occurred_at) desc') : []
    const models = [...new Map([...bots, ...used.map((row) => ({ provider: s(row.provider), model: s(row.model) }))]
      .filter(({ provider, model }) => provider && model).map(({ provider, model }) => [`${provider} ${model}`, { provider, model }])).values()]
    return { bots, routines, channels, threads, models }
  } finally {
    db.close()
  }
}
