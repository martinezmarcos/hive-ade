import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/contract'
import { avatarOf } from './avatar'
import { scheduleText } from './database'
import { OpenBot, parseOpenBotRead, type BotNotice, type OpenBotRead } from './openbot'

const NOW = Date.parse('2026-12-18T12:00:00.000Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

describe('OpenBot', () => {
  let root: string
  let db: DatabaseSync
  let running: boolean
  let focused: boolean
  let notices: BotNotice[]
  let settings: typeof DEFAULT_SETTINGS
  let read: { value: OpenBotRead; set: (value: OpenBotRead) => void }
  const run = (sql: string, ...values: (string | number | null)[]) => db.prepare(sql).run(...values)

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'hive-openbot-'))
    running = true
    focused = false
    notices = []
    read = { value: {}, set: (value) => (read.value = value) }
    settings = structuredClone(DEFAULT_SETTINGS)
  })
  afterEach(() => {
    try { db.close() } catch { /* not every test opens one */ }
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  })

  const create = () => {
    db = new DatabaseSync(join(root, 'openbot.db'))
    db.exec(`pragma journal_mode = wal;
      create table projection_agents (agent_id text, agent_json text, sort_order integer);
      create table projection_threads (thread_id text, agent_id text, last_event_sequence integer);
      create table projection_provider_sessions (id text, provider text, external_session_id text);
      create table projection_turns (turn_id text, thread_id text, provider_session_id text, status text, started_at text, completed_at text);
      create table projection_deliveries (delivery_id text, turn_id text, error text, recipient_agent_id text, status text);
      create table projection_thread_messages (thread_id text, turn_id text, author text, item_type text, ordinal integer, message_json text, message_id text);
      create table projection_thread_reads (thread_id text, member_id text, through_message_id text);
      create table projection_thread_activities (thread_id text, turn_id text, activity_type text, payload_json text);
      create table projection_agent_routines (routine_id text, agent_id text, name text, active integer, timezone text, created_at text);
      create table projection_routine_triggers (routine_id text, schedule_json text, next_run_at text);
      create table projection_routine_runs (run_id text, routine_id text, delivery_id text, status text, error text, created_at text, updated_at text, agent_id text, routine_name text);`)
  }
  const agent = (id: string, provider = 'opencode', more = {}) => {
    run('insert into projection_agents values (?, ?, 1)', id, JSON.stringify({ name: id.toUpperCase(), title: 'Helper', provider, workspacePath: `/bots/${id}`, threadId: `thread-${id}`, ...more }))
    run('insert into projection_threads values (?, ?, 1)', `thread-${id}`, id)
  }
  const turn = (id: string, of: string, status = 'running', session: string | null = null) => {
    run('insert into projection_turns values (?, ?, ?, ?, ?, null)', id, `thread-${of}`, session, status, ago(5))
    message(id, of, 'user', null, { text: `Do ${id}\nwith care` })
  }
  let ordinal = 0
  const message = (turnId: string, of: string, author: string, type: string | null, body: object) =>
    run('insert into projection_thread_messages values (?, ?, ?, ?, ?, ?, ?)', `thread-${of}`, turnId, author, type, ++ordinal, JSON.stringify({ id: `m${ordinal}`, createdAt: ago(4), ...body }), `m${ordinal}`)
  const activity = (turnId: string, of: string, type: string, requestId: string) =>
    run('insert into projection_thread_activities values (?, ?, ?, ?)', `thread-${of}`, turnId, type, JSON.stringify({ requestId }))
  const start = () => new OpenBot({
    read, folder: root, home: root, emit: () => {}, settings: () => settings, focused: () => focused, show: (notice) => notices.push(notice),
    launch: async () => {}, running: async () => running, now: () => NOW
  })

  it('is absent without a database, and unreadable with one it does not understand', async () => {
    const bot = start()
    expect((await bot.api.watch()).status).toBe('absent')
    db = new DatabaseSync(join(root, 'openbot.db'))
    db.exec('create table other (a text)')
    expect(await bot.api.watch()).toEqual({ status: 'unreadable', agents: [], routines: [], channels: [], threads: [] })
  })

  it('follows a turn from work to a question and to its end, and tells each once', async () => {
    create()
    agent('ada')
    agent('leo')
    turn('t1', 'ada')
    message('t1', 'ada', 'assistant', 'commentary', { text: 'Looking at the files\n- two of them' })
    const bot = start()
    const first = await bot.api.watch()
    expect(first).toMatchObject({ status: 'running', agents: [{ id: 'ada', state: 'working', agent: 'opencode', task: 'Do t1', steps: [{ title: 'Looking at the files', status: 'working', lines: [{ text: '- two of them' }] }] }, { id: 'leo', state: 'idle' }] })
    expect(notices).toEqual([])

    activity('t1', 'ada', 'prompt.requested', 'q1')
    message('t1', 'ada', 'assistant', 'question_prompt', { questionPrompt: { requestId: 'q1', questions: [{ question: 'Which build?' }] } })
    expect((await bot.api.watch()).agents[0]).toMatchObject({ state: 'needs-input', question: 'Which build?' })
    await bot.api.watch()
    expect(notices).toMatchObject([{ title: 'ADA needs you', body: 'OpenBot · Which build?', agentId: 'ada' }])

    activity('t1', 'ada', 'prompt.resolved', 'q1')
    expect((await bot.api.watch()).agents[0]).toMatchObject({ state: 'working', question: null })
    run(`update projection_turns set status = 'completed', completed_at = ?`, ago(0))
    expect((await bot.api.watch()).agents[0]).toMatchObject({ state: 'done', since: NOW, steps: [{ status: 'done' }] })
    expect(notices.map((n) => n.title)).toEqual(['ADA needs you', 'ADA is done'])
  })

  it('does not show the text of a secret question', async () => {
    create()
    agent('ada')
    turn('t1', 'ada')
    activity('t1', 'ada', 'prompt.requested', 'q1')
    message('t1', 'ada', 'assistant', 'question_prompt', { questionPrompt: { requestId: 'q1', questions: [{ question: 'The key?', isSecret: true }] } })
    expect((await start().api.watch()).agents[0]).toMatchObject({ state: 'needs-input', question: null })
  })

  it('says that work stopped when OpenBot is closed', async () => {
    create()
    agent('ada')
    turn('t1', 'ada')
    running = false
    expect(await start().api.watch()).toMatchObject({ status: 'closed', agents: [{ state: 'stopped' }] })
  })

  it('reads the steps of Claude from its own conversation, only those of this turn', async () => {
    create()
    agent('ada', 'claude')
    run(`insert into projection_provider_sessions values ('s', 'claude', 'session-1')`)
    turn('t1', 'ada', 'running', 's')
    const folder = join(root, '.claude/projects/-bots-ada')
    mkdirSync(folder, { recursive: true })
    const use = (id: string, at: string, command: string) => JSON.stringify({ type: 'assistant', timestamp: at, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })
    writeFileSync(join(folder, 'session-1.jsonl'), `${use('old', ago(60), 'before')}\n${use('new', ago(3), 'npm test')}\n`)
    const bot = start()
    expect((await bot.api.watch()).agents[0]!.steps).toMatchObject([{ id: 'new', title: 'npm test', status: 'working' }])
    expect(await bot.api.log('ada', 'new')).toEqual([{ kind: 'text', text: '$ npm test' }])
    await expect(bot.api.log('ada', 'nothing')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('tells a run of a routine once, with its name and why it failed', async () => {
    create()
    agent('ada')
    run(`insert into projection_agent_routines values ('r', 'ada', 'Standup', 1, 'UTC', '1')`)
    run(`insert into projection_routine_triggers values ('r', ?, ?)`, JSON.stringify({ kind: 'weekdays', time: '09:00' }), ago(-60))
    run(`insert into projection_routine_runs values ('run', 'r', 'd', 'running', null, ?, ?, 'ada', 'Standup')`, ago(5), ago(5))
    run(`insert into projection_deliveries values ('d', 't1', null, 'ada', 'running')`)
    turn('t1', 'ada')
    const bot = start()
    expect(await bot.api.watch()).toMatchObject({
      agents: [{ routineId: 'r' }], routines: [{ name: 'Standup', agentName: 'ADA', schedule: 'Weekdays at 09:00', nextRunAt: NOW + 3_600_000, lastRun: { status: 'running', endedAt: null } }]
    })
    run(`update projection_turns set status = 'failed', completed_at = ?`, ago(0))
    run(`update projection_routine_runs set status = 'failed', error = 'No credit', updated_at = ?`, ago(0))
    expect((await bot.api.watch()).routines[0]!.lastRun).toMatchObject({ status: 'failed', error: 'No credit', endedAt: NOW })
    expect(notices).toMatchObject([{ title: 'Standup failed', body: 'OpenBot · ADA · No credit', routineId: 'r' }])
  })

  it('stays quiet when it is turned off or the window is in front', async () => {
    for (const quiet of [() => (settings.notifications.openbot = false), () => ((settings.notifications.openbot = true), (focused = true))]) {
      rmSync(join(root, 'openbot.db'), { force: true })
      for (const end of ['-wal', '-shm']) rmSync(join(root, `openbot.db${end}`), { force: true })
      create()
      agent('ada')
      turn('t1', 'ada')
      quiet()
      const bot = start()
      await bot.api.watch()
      run(`update projection_turns set status = 'completed', completed_at = ?`, ago(0))
      expect((await bot.api.watch()).agents[0]!.state).toBe('done')
      db.close()
    }
    expect(notices).toEqual([])
  })

  describe('through Local scripts', () => {
    let server: Server
    let calls: { method: string; url: string; body: unknown }[]
    let pending: object
    let status: number
    const script = (name: string, text: string) => writeFileSync(join(root, 'automation', name), text)

    beforeEach(async () => {
      calls = []
      status = 200
      pending = { prompts: [], approvals: [], browserTakeovers: [] }
      server = createServer((request, response) => {
        let text = ''
        request.on('data', (part) => (text += part)).on('end', () => {
          if (request.headers.authorization !== 'Bearer secret' || request.headers.origin) return response.writeHead(401).end()
          if (request.method === 'POST') calls.push({ method: 'POST', url: request.url!, body: JSON.parse(text) })
          response.writeHead(request.method === 'POST' ? status : 200, { 'Content-Type': 'application/json' })
          response.end(JSON.stringify(request.url === '/v1/agents' ? [{ id: 'ada' }] : request.url!.endsWith('/pending') ? pending : request.url!.endsWith('/settings') && status === 409 ? { error: 'Available: claude: a, b.' } : request.url!.endsWith('/messages') ? { messageId: 'other', deliveries: [{ id: 'd-7', status: 'queued' }] } : { ok: true }))
        })
      })
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      mkdirSync(join(root, 'automation'))
      script('url', `http://127.0.0.1:${(server.address() as AddressInfo).port}\n`)
      script('token', 'secret\n')
      create()
      agent('ada')
      agent('leo')
      turn('t1', 'ada')
    })
    afterEach(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))

    const approval = { requestId: 'a/1', kind: 'command', command: 'rm -r build', cwd: '/work', reason: null, grantRoot: null, permissions: null }

    it('reaches only the agents that allow it, and answers a question whole', async () => {
      const ask = (id: string, more = {}) => ({ id, header: '', question: `${id}?`, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], ...more })
      pending = { prompts: [{ requestId: 'p1', requiresOpenBot: false, questions: [ask('one'), ask('many', { multiSelect: true }), ask('typed', { options: null })] }], approvals: [], browserTakeovers: [] }
      const bot = start()
      const [ada, leo] = (await bot.api.watch()).agents
      expect(ada).toMatchObject({ reachable: true, state: 'needs-input', question: 'one?', requests: [{ kind: 'question', questions: [{ multiple: false }, { multiple: true }, { options: null }] }] })
      expect(leo).toMatchObject({ reachable: false, requests: [] })
      await expect(bot.api.answer('ada', 'p1', { one: ['A'], many: ['A', 'B'] })).rejects.toMatchObject({ code: 'invalid' })
      await expect(bot.api.answer('ada', 'p1', { one: ['A', 'B'], many: ['A'], typed: ['x'] })).rejects.toMatchObject({ code: 'invalid' })
      expect(calls).toEqual([])
      await bot.api.answer('ada', 'p1', { one: ['A'], many: ['A', 'B'], typed: ['fine'] })
      expect(calls).toEqual([{ method: 'POST', url: '/v1/agents/ada/prompts/p1/answer', body: { answers: { one: ['A'], many: ['A', 'B'], typed: ['fine'] } } }])
    })

    it('accepts only an approval that was shown', async () => {
      const bot = start()
      expect((await bot.api.watch()).agents[0]!.state).toBe('working')
      pending = { prompts: [], approvals: [approval], browserTakeovers: [] }
      await expect(bot.api.decide('ada', 'a/1', 'accept')).rejects.toMatchObject({ code: 'conflict' })
      expect(calls).toEqual([])
      expect((await bot.api.watch()).agents[0]).toMatchObject({ state: 'needs-input', requests: [{ kind: 'approval', command: 'rm -r build', cwd: '/work' }] })
      expect(notices).toMatchObject([{ title: 'ADA needs you', body: 'OpenBot · rm -r build' }])
      pending = { prompts: [], approvals: [], browserTakeovers: [] }
      await bot.api.decide('ada', 'a/1', 'decline')
      expect(calls).toEqual([{ method: 'POST', url: '/v1/agents/ada/approvals/a%2F1/respond', body: { decision: 'decline' } }])
      expect((await bot.api.watch()).agents[0]!.state).toBe('working')
    })

    it('believes the API over the database once something was answered', async () => {
      activity('t1', 'ada', 'prompt.requested', 'q1')
      expect((await start().api.watch()).agents[0]).toMatchObject({ reachable: true, state: 'working', question: null })
    })

    it('leaves to OpenBot what cannot be shown whole', async () => {
      pending = {
        prompts: [{ requestId: 'p', requiresOpenBot: true, questions: [] }], browserTakeovers: [{ requestId: 'b', requiresOpenBot: true }],
        approvals: [{ ...approval, requestId: 'new', kind: 'something-new' }, { ...approval, requestId: 'empty', command: null }]
      }
      const bot = start()
      expect((await bot.api.watch()).agents[0]!.requests.map((r) => r.kind)).toEqual(['elsewhere', 'elsewhere', 'elsewhere', 'elsewhere'])
      await expect(bot.api.decide('ada', 'new', 'accept')).rejects.toMatchObject({ code: 'invalid' })
    })

    it('sends work with a key, and says why it was refused', async () => {
      const bot = start()
      await bot.api.watch()
      expect(await bot.api.send('ada', ' Look at this ')).toBe('d-7')
      expect(calls).toMatchObject([{ url: '/v1/agents/ada/messages', body: { text: 'Look at this', clientMessageId: expect.stringMatching(/.{8}/) } }])
      status = 429
      await expect(bot.api.send('ada', 'More')).rejects.toMatchObject({ code: 'conflict' })
      await expect(bot.api.send('ada', ' ')).rejects.toMatchObject({ code: 'invalid' })
    })

    it('runs, pauses and resumes a routine, but not one that runs or is not its own', async () => {
      run(`insert into projection_agent_routines values ('r/1', 'ada', 'Standup', 1, 'UTC', '1')`)
      const bot = start()
      await bot.api.watch()
      await bot.api.runRoutine('ada', 'r/1')
      await bot.api.setRoutineActive('ada', 'r/1', false)
      expect(calls).toEqual([
        { method: 'POST', url: '/v1/agents/ada/routines/r%2F1/run', body: {} }, { method: 'POST', url: '/v1/agents/ada/routines/r%2F1', body: { active: false } }
      ])
      await expect(bot.api.runRoutine('leo', 'r/1')).rejects.toMatchObject({ code: 'not-found' })
      status = 409
      await expect(bot.api.runRoutine('ada', 'r/1')).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('routine') })
      run(`insert into projection_routine_runs values ('run', 'r/1', null, 'queued', null, ?, ?, 'ada', 'Standup')`, ago(1), ago(1))
      await bot.api.watch()
      calls = []
      await expect(bot.api.runRoutine('ada', 'r/1')).rejects.toMatchObject({ code: 'conflict' })
      expect(calls).toEqual([])
    })

    it('changes the model and starts a new chat, and gives the reason of OpenBot when it refuses', async () => {
      const bot = start()
      await bot.api.watch()
      await bot.api.setModel('ada', { provider: 'claude', model: ' opus ', effort: null })
      await bot.api.setModel('ada', { provider: 'claude', model: 'opus', effort: 'low' })
      await bot.api.newChat('ada')
      expect(calls.map((call) => [call.url, call.body])).toEqual([
        ['/v1/agents/ada/settings', { provider: 'claude', model: 'opus' }], ['/v1/agents/ada/settings', { provider: 'claude', model: 'opus', reasoningEffort: 'low' }], ['/v1/agents/ada/context/clear', {}]
      ])
      status = 409
      await expect(bot.api.setModel('ada', { provider: 'claude', model: 'x', effort: null })).rejects.toMatchObject({ code: 'conflict', message: 'Available: claude: a, b.' })
      await expect(bot.api.newChat('ada')).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Wait') })
      await expect(bot.api.setModel('ada', { provider: 'claude', model: ' ', effort: null })).rejects.toMatchObject({ code: 'invalid' })
      await expect(bot.api.newChat('gone')).rejects.toMatchObject({ code: 'not-found' })
    })

    it('never takes the token anywhere but this computer', async () => {
      const port = (server.address() as AddressInfo).port
      for (const url of [`http://127.0.0.1.example.com:${port}`, `http://localhost:${port}`, `http://127.0.0.1:${port}@example.com`]) {
        script('url', url)
        expect((await start().api.watch()).agents[0]!.reachable).toBe(false)
      }
    })
  })

  it('reads the chat without what only OpenBot understands', async () => {
    create()
    agent('ada')
    agent('leo')
    message('t1', 'ada', 'user', 'agent_welcome', { text: 'Instructions of OpenBot' })
    message('t1', 'ada', 'user', null, { text: '@[plan.pdf](attachment:1-2)Read this', attachments: [{ name: 'plan.pdf' }], turnId: 't1', delivery: { status: 'completed' } })
    message('t1', 'ada', 'assistant', 'commentary', { text: 'Reading it' })
    message('t1', 'ada', 'assistant', 'question_prompt', { text: 'x', questionPrompt: {
      questions: [{ id: 'a', question: 'Which part?' }, { id: 'b', question: 'The password?', isSecret: true }],
      resolution: { responses: { a: { answers: ['The first'] }, b: { answers: ['hunter2'] } } }
    } })
    message('t1', 'ada', 'system', 'memory-changes', { text: 'Memory: 1 saved' })
    message('t1', 'ada', 'assistant', 'final_answer', { text: '**Done**' })
    message('t2', 'ada', 'user', 'routine', { text: 'Check', routine: { name: 'Morning' }, turnId: 't2' })
    message('t2', 'ada', 'agent', 'agent-exchange', { text: 'Hello', senderAgentId: 'leo', turnId: 't2' })
    message('', 'ada', 'user', null, { text: 'And this', delivery: { status: 'queued' } })
    const { api } = start()
    const chat = await api.chat('ada', 100)
    expect(chat.more).toBe(false)
    expect(chat.messages.map((m) => [m.from, m.by, m.text, m.progress, m.status])).toEqual([
      ['user', null, '@plan.pdf Read this', false, 'sent'], ['agent', null, 'Reading it', true, 'sent'],
      ['agent', null, 'Which part?\n\nIt asked for something secret.', false, 'sent'], ['user', null, 'The first', false, 'sent'],
      ['agent', null, '**Done**', false, 'sent'], ['user', 'Morning', 'Check', false, 'sent'], ['user', 'LEO', 'Hello', false, 'sent'], ['user', null, 'And this', false, 'queued']
    ])
    expect(JSON.stringify(chat)).not.toContain('hunter2')
    expect(await api.chat('ada', 2)).toMatchObject({ more: true, messages: [{ text: 'Hello' }, { text: 'And this' }] })
    expect(await api.chat('leo', 2)).toEqual({ more: false, messages: [], readMark: 0 })
    await expect(api.chat('gone', 2)).rejects.toMatchObject({ code: 'not-found' })
  })

  it('tells which message is which delivery, and how it went', async () => {
    create()
    agent('ada')
    run(`insert into projection_deliveries values ('d1', 't1', 'No credit left', 'ada', 'failed')`)
    run(`insert into projection_deliveries values ('d2', null, null, 'ada', 'queued')`)
    run(`insert into projection_deliveries values ('d3', 't3', null, 'ada', 'starting')`)
    message('t1', 'ada', 'user', null, { text: 'Hi', delivery: { id: 'd1', status: 'failed' } })
    const { api } = start()
    expect((await api.chat('ada', 9)).messages).toMatchObject([{ deliveryId: 'd1', status: 'failed', error: 'No credit left' }])
    expect(await Promise.all(['d1', 'd2', 'd3'].map((id) => api.delivery('ada', id)))).toEqual([
      { status: 'failed', error: 'No credit left' }, { status: 'queued', error: null }, { status: 'running', error: null }
    ])
    await expect(api.delivery('leo', 'd1')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('shows each run of a routine once, with how it is now', async () => {
    create()
    agent('ada')
    const ran = (id: string, status: string, error: string | null = null) =>
      run('insert into projection_routine_runs values (?, ?, null, ?, ?, ?, ?, ?, ?)', id, 'r', status, error, ago(9), ago(2), 'ada', 'Standup')
    const event = (status: string, id: string) => message('', 'ada', 'system', `routine-run-event:${status}:r:${id}`, { text: status })
    ran('here', 'succeeded')
    ran('elsewhere', 'failed', 'No credit left')
    message('t1', 'ada', 'user', 'routine', { text: 'Check', routine: { name: 'Standup', runId: 'here' }, turnId: 't1' })
    event('running', 'here')
    event('running', 'elsewhere')
    event('succeeded', 'here')
    event('failed', 'elsewhere')
    event('running', 'forgotten')
    const { messages, more } = await start().api.chat('ada', 2)
    expect(more).toBe(false)
    expect(messages).toMatchObject([
      { from: 'user', by: 'Standup', run: { id: 'here', status: 'succeeded', endedAt: NOW - 120_000, error: null } },
      { id: 'run:elsewhere', from: 'note', run: { routineId: 'r', routine: 'Standup', status: 'failed', error: 'No credit left' } }
    ])
  })

  it('counts what was read neither in OpenBot nor in Hive', async () => {
    create()
    agent('ada')
    agent('leo')
    for (const of of ['ada', 'leo']) {
      message('t', of, 'user', null, { text: 'Hi' })
      message('t', of, 'assistant', 'final_answer', { text: 'One' })
    }
    const { api } = start()
    const unread = async () => (await api.watch()).agents.map((a) => a.unread)
    expect(await unread()).toEqual([0, 0])
    // Two accounts of the same person: the furthest counts.
    run(`insert into projection_thread_reads values ('thread-ada', 'old', ?), ('thread-ada', 'new', ?)`, `m${ordinal - 3}`, `m${ordinal - 2}`)
    expect(await unread()).toEqual([0, 0])
    message('t', 'ada', 'assistant', 'commentary', { text: 'Looking' })
    message('t', 'ada', 'assistant', 'final_answer', { text: 'Two' })
    expect(await unread()).toEqual([1, 0])
    const { readMark } = await api.chat('ada', 10)
    message('t', 'ada', 'assistant', 'final_answer', { text: 'Three' })
    await api.markRead('ada', readMark)
    expect(await unread()).toEqual([1, 0])
    await api.markRead('ada', readMark - 1)
    expect(read.value).toEqual({ 'thread-ada': readMark })
    await expect(api.markRead('gone', 1)).rejects.toMatchObject({ code: 'not-found' })
    expect(parseOpenBotRead({ a: 'x' })).toEqual({})
    run('drop table projection_thread_reads')
    expect((await start().api.watch()).status).toBe('running')
  })

  it('reads channels and threads, and lives without them', async () => {
    create()
    agent('ada', 'claude', { model: 'opus', reasoningEffort: 'low' })
    agent('leo')
    expect(await start().api.watch()).toMatchObject({ status: 'running', channels: [], threads: [], agents: [{ model: 'opus', effort: 'low' }, { model: '' }] })
    db.exec(`create table projection_channels (channel_id text, channel_json text);
      create table projection_channel_messages (channel_id text, message_id text, sequence integer, message_json text);
      create table projection_agent_threads (thread_id text, agent_id text, title text, outcome text, error text, archived_at text);
      alter table projection_threads add column active_turn_id text; alter table projection_threads add column updated_at text;
      create table agent_usage_records (provider text, model text, occurred_at text);
      insert into agent_usage_records values ('claude', 'haiku', '1'), ('claude', 'opus', '2'), ('codex', 'gpt', '3')`)
    const channel = (id: string, more = {}) => run('insert into projection_channels values (?, ?)', id, JSON.stringify({ id, name: id, title: 'Ship it', members: [{ agentId: 'ada' }], leadAgentId: 'ada', ...more }))
    channel('build')
    channel('old', { archived: true })
    let sequence = 0
    const say = (author: object, body: object, superseded = false) =>
      run('insert into projection_channel_messages values (?, ?, ?, ?)', 'build', `c${++sequence}`, sequence, JSON.stringify({ author, superseded, message: { id: `c${sequence}`, createdAt: ago(9 - sequence), ...body } }))
    const ada = { kind: 'agent', id: 'ada', name: 'ADA' }
    say({ kind: 'member', id: 'me', name: 'Me' }, { author: 'user', text: 'Build it' })
    say(ada, { author: 'system', text: 'LEO: do the back' })
    say(ada, { author: 'assistant', itemType: 'commentary', text: 'Looking' })
    say(ada, { author: 'assistant', itemType: 'agentMessage', text: 'Wrong' }, true)
    say(ada, { author: 'assistant', text: 'Done' })
    run(`insert into projection_threads values ('side', 'ada', 7, 'turn', ?), ('shut', 'ada', 2, null, ?)`, ago(1), ago(2))
    run(`insert into projection_agent_threads values ('side', 'ada', 'Try it', null, null, null), ('shut', 'ada', 'Gone', 'completed', null, '1')`)
    message('t', 'ada', 'system', 'context-reset', { text: 'Cleared' })
    run(`insert into projection_thread_messages values ('side', 't', 'assistant', null, 1, ?, 'x')`, JSON.stringify({ id: 'x', text: 'On the side' }))
    const { api } = start()
    const state = await api.watch()
    expect(state).toMatchObject({
      channels: [{ id: 'build', about: 'Ship it', members: ['ada'], leadId: 'ada', at: Date.parse(ago(4)) }],
      threads: [{ id: 'side', agentId: 'ada', title: 'Try it', state: 'working', chatVersion: 7 }]
    })
    expect((await api.channel('build', 9)).messages.map((m) => [m.from, m.by, m.agentId, m.text, m.progress])).toEqual([
      ['user', null, null, 'Build it', false], ['note', 'ADA', 'ada', 'LEO: do the back', false], ['agent', 'ADA', 'ada', 'Looking', true], ['agent', 'ADA', 'ada', 'Done', false]
    ])
    expect(await api.channel('build', 1)).toMatchObject({ more: true, messages: [{ text: 'Done' }] })
    expect((await api.thread('side', 9)).messages).toMatchObject([{ from: 'agent', text: 'On the side' }])
    expect((await api.chat('ada', 9)).messages).toMatchObject([{ from: 'new-chat', text: 'Cleared' }])
    expect(await api.models()).toEqual([{ provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'gpt' }, { provider: 'claude', model: 'haiku' }])
    // A version without tasks still has its channels.
    expect(state.channels[0]).toMatchObject({ tasks: [], working: [], unread: 0 })
    await expect(api.channel('nope', 9)).rejects.toMatchObject({ code: 'not-found' })
    await expect(api.thread('thread-ada', 9)).rejects.toMatchObject({ code: 'not-found' })
    run(`update projection_channel_messages set message_json = replace(message_json, 'Done', 'Done!') where sequence = 5`)
    expect((await api.watch()).channels[0]!.chatVersion).not.toBe(state.channels[0]!.chatVersion)
    running = false
    expect((await start().api.watch()).threads[0]!.state).toBe('stopped')
  })

  it('reads who does what in a channel, and what was not read', async () => {
    create()
    agent('ada')
    agent('leo')
    db.exec(`create table projection_channels (channel_id text, channel_json text);
      create table projection_channel_messages (channel_id text, message_id text, sequence integer, message_json text);
      create table projection_channel_reads (channel_id text, member_id text, through_sequence integer);
      create table projection_channel_tasks (task_id text, channel_id text, task_json text);
      create table projection_channel_assignments (assignment_id text, channel_id text, task_id text, delivery_id text, assignment_json text)`)
    run('insert into projection_channels values (?, ?)', 'build', JSON.stringify({ id: 'build', name: 'Build', members: [{ agentId: 'ada' }, { agentId: 'leo' }], leadAgentId: 'ada' }))
    const say = (sequence: number, kind: string, body: object) =>
      run('insert into projection_channel_messages values (?, ?, ?, ?)', 'build', `c${sequence}`, sequence, JSON.stringify({ author: { kind, id: 'leo' }, message: { id: `c${sequence}`, createdAt: ago(9), author: 'assistant', text: 'x', ...body } }))
    say(1, 'agent', {})
    say(2, 'agent', { itemType: 'commentary' })
    say(3, 'member', { author: 'user' })
    say(4, 'agent', {})
    say(5, 'agent', { itemType: 'agentMessage' })
    const task = (id: string, parentTaskId: string | null, ownerAgentId: string, taskState: string, more = {}) =>
      run('insert into projection_channel_tasks values (?, ?, ?)', id, 'build', JSON.stringify({ id, parentTaskId, ownerAgentId, state: taskState, instruction: `Do ${id}\n\nAll of it`, expectedResult: 'A list', error: null, dependencies: [], ...more }))
    task('lost', 'gone', 'leo', 'completed')
    task('root', null, 'ada', 'waiting', { dependencies: ['back', 'front'] })
    task('back', 'root', 'leo', 'running')
    task('front', 'root', 'leo', 'queued', { dependencies: ['back'] })
    task('new', 'root', 'leo', 'a-state-of-tomorrow')
    turn('t-back', 'leo')
    run(`insert into projection_deliveries (delivery_id, turn_id) values ('d-back', 't-back')`)
    const give = (id: string, agentId: string, assignmentState: string, delivery: string | null) =>
      run('insert into projection_channel_assignments values (?, ?, ?, ?, ?)', id, 'build', 'back', delivery, JSON.stringify({ agentId, state: assignmentState }))
    give('a1', 'ada', 'failed', null)
    give('a2', 'leo', 'running', 'd-back')

    const { api } = start()
    const channel = (await api.watch()).channels[0]!
    expect(channel).toMatchObject({ working: ['leo'], unread: 0 })
    expect(channel.tasks.map((t) => [t.id, t.parentId, t.agentId, t.state, t.after, t.tries])).toEqual([
      ['root', null, 'ada', 'waiting', [], 0], ['back', 'root', 'leo', 'working', [], 2], ['front', 'root', 'leo', 'queued', ['back'], 0], ['new', 'root', 'leo', 'waiting', [], 0]
    ])
    expect(channel.tasks[1]).toMatchObject({ title: 'Do back', text: 'Do back\n\nAll of it', expected: 'A list', startedAt: Date.parse(ago(5)), endedAt: null })

    // Never opened says nothing. After that, only answers count, and each account has its own mark.
    run(`insert into projection_channel_reads values ('build', 'me', 1), ('build', 'local', 0)`)
    expect((await api.watch()).channels[0]!.unread).toBe(2)
    await api.markRead('build', 4)
    expect((await api.watch()).channels[0]!.unread).toBe(1)
    running = false
    expect((await start().api.watch()).channels[0]).toMatchObject({ working: [], tasks: [{ state: 'waiting' }, { state: 'paused' }, {}, {}] })
  })

  it('says when a chat has something new', async () => {
    create()
    agent('ada')
    const { api } = start()
    const before = (await api.watch()).agents[0]!.chatVersion
    run('update projection_threads set last_event_sequence = 9')
    expect([before, (await api.watch()).agents[0]!.chatVersion]).toEqual([1, 9])
  })

  it('gives an agent the face it has in OpenBot', () => {
    // Worked out with the functions of OpenBot itself.
    expect(avatarOf('first-bot:face:74', null, null)).toEqual({ shape: 'cercle', expression: 'curieux', color: '#e8483f' })
    expect(avatarOf('first-bot:face:226', 185, undefined)).toEqual({ shape: 'pentagone', expression: 'neutre', color: '#2fbfa0' })
    expect(avatarOf('first-bot:poulpe:face:74', 0, '#A8324E')).toMatchObject({ shape: 'poulpe', color: '#a8324e' })
    expect(avatarOf('x', 7, 'red; }').color).toMatch(/^#[\da-f]{6}$/)
  })

  it('names every kind of schedule', () => {
    expect(['hourly', 'weekly', 'monthly', 'interval', 'custom', 'other'].map((kind) =>
      scheduleText({ kind, minute: 5, weekday: 5, day: 3, time: '17:00', amount: 6, unit: 'hours', expression: '0 9 * * 1' })
    )).toEqual(['Every hour at :05', 'Fridays at 17:00', 'Day 3 of the month at 17:00', 'Every 6 hours', 'Cron 0 9 * * 1', 'Custom schedule'])
  })
})
