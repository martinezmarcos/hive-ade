import { HiveError, type AgentStep, type HiveApi, type OpenBotAgent, type OpenBotMessage, type OpenBotRoutine, type OpenBotState, type OpenBotTask } from '../contract'

const MINUTE = 60_000
const FACES: Record<string, OpenBotAgent['avatar']> = {
  'b-ada': { shape: 'nuage', expression: 'surpris', color: '#e152b0' }, 'b-rex': { shape: 'hexagone', expression: 'mefiant', color: '#e8483f' },
  'b-mia': { shape: 'poulpe', expression: 'heureux', color: '#3ecf8e' }, 'b-sol': { shape: 'triangle', expression: 'triste', color: '#f0b429' },
  'b-ivy': { shape: 'squircle', expression: 'curieux', color: '#8b5cf6' }, 'b-tom': { shape: 'capsule', expression: 'somnolent', color: '#f08a24' }
}

/** One agent works while something watches. The others show each state a view has to draw. */
export function fakeOpenBot(deps: { now: () => number; reply: <T>(body: () => T) => Promise<T>; emit: (state: OpenBotState) => void }): HiveApi['openbot'] {
  const began = deps.now()
  let timer: ReturnType<typeof setInterval> | null = null
  let ran = 0
  /** What the user answered or sent, by agent. */
  const answered = new Set<string>()
  const sent = new Map<string, string>()
  const chats = new Map<string, OpenBotMessage[]>()
  const models = new Map<string, Pick<OpenBotAgent, 'agent' | 'provider' | 'model' | 'effort'>>()
  let said = 0
  const unread = new Map([['b-mia', 1], ['b-sol', 2], ['c-launch', 3]])
  /** What the user changed in each routine. */
  const routines = new Map<string, Partial<OpenBotRoutine>>()
  const line = (from: OpenBotMessage['from'], minutesAgo: number, text: string, rest: Partial<OpenBotMessage> = {}): OpenBotMessage => ({
    id: `m-${++said}`, from, text, at: began - minutesAgo * MINUTE, by: null, progress: false, files: [], status: 'sent', agentId: null, error: null, deliveryId: null, run: null, ...rest
  })
  chats.set('b-ada', [
    ...Array.from({ length: 100 }, (_, i) => line(i % 2 ? 'agent' : 'user', 5000 - i * 30, i % 2 ? `Done with batch ${(i + 1) / 2}. Nothing urgent.` : `Look at batch ${i / 2 + 1}`)),
    line('user', 1500, 'Which issues should we fix first? The list is in the file.', { files: ['issues.csv'] }),
    line('agent', 1499, 'Reading the list.', { progress: true }),
    line('agent', 1498, 'Checking which ones have a duplicate.', { progress: true }),
    line('agent', 1495, '## Fix first\n\n1. **Checkout totals**, reported 6 times. See [#412](https://example.com/412)\n2. `payments.retry()` gives up too soon\n\n```ts\nretry({ times: 1 }) // should be 3\n```\n\n| Issue | Reports |\n|---|---|\n| Totals | 6 |\n| Retry | 2 |'),
    line('user', 1490, 'Good, do that every morning'),
    line('note', 1489, 'The model changed for this chat.'),
    line('user', 1470, 'Sort the new issues and tell me what matters.\n\n1. Read every issue opened since the last run\n2. Group them by area, and join the ones that say the same\n3. Tell me only what is worth doing today, with a link to each one\n4. If nothing is urgent, say so in one line', { by: 'Morning triage', run: { id: 'run-1', routineId: 'r-triage', routine: 'Morning triage', status: 'succeeded', startedAt: began - 1470 * MINUTE, endedAt: began - 1448 * MINUTE, error: null } }),
    line('agent', 1449, 'Nothing urgent today.'),
    line('note', 700, '', { id: 'run:run-x', run: { id: 'run-x', routineId: 'r-gone', routine: 'Weekly cleanup', status: 'failed', startedAt: began - 702 * MINUTE, endedAt: began - 700 * MINUTE, error: 'The provider reached its usage limit.' } }),
    line('user', 600, 'Close the duplicates', { status: 'failed', error: 'The provider reached its usage limit.', deliveryId: 'd-old' }),
    line('user', 4, 'Sort the new issues and tell me what matters', { by: 'Morning triage', run: { id: 'run-2', routineId: 'r-triage', routine: 'Morning triage', status: 'running', startedAt: began - 4 * MINUTE, endedAt: null, error: null } }),
    line('agent', 3, 'I found 23 open issues, 6 of them new. Grouping them now.', { progress: true })
  ])
  const from = (agentId: string, by: string, minutesAgo: number, text: string, rest: Partial<OpenBotMessage> = {}) => line('agent', minutesAgo, text, { agentId, by, ...rest })
  const rooms = new Map<string, OpenBotMessage[]>([
    ['c-launch', [
      line('user', 300, 'Get the checkout ready to launch. Ivy leads.'),
      line('note', 299, 'Rex: review the checkout branch and list what blocks the launch', { agentId: 'b-ivy', by: 'Ivy' }),
      from('b-rex', 'Rex', 290, 'Reading the branch.', { progress: true }), from('b-rex', 'Rex', 280, 'Running the tests.', { progress: true }),
      from('b-rex', 'Rex', 270, 'Two things block it:\n\n1. Totals round **twice**\n2. `payments.retry()` gives up too soon'),
      from('b-ivy', 'Ivy', 260, 'Rex found two blockers. Leo writes the note for the team once they are fixed.')
    ]],
    ['c-docs', []],
    ['t-fees', [line('user', 60, 'Compare the fees in a table'), line('agent', 55, '| Provider | Fee |\n|---|---|\n| One | 2.9% |\n| Two | 1.4% |')]],
    ['t-old', [line('user', 4000, 'Try the import again'), line('agent', 3990, 'The file is not there any more.')]]
  ])
  const read = (all: OpenBotMessage[] | undefined, limit: number) => {
    if (!all) throw new HiveError('not-found', 'That chat is gone.')
    return { messages: structuredClone(all.slice(-limit)), more: all.length > limit, readMark: all.length }
  }
  chats.set('b-mia', [line('user', 50, 'Compare three payment providers'), line('agent', 35, 'The second one is cheaper above 1,000 payments a month.')])

  const step = (id: string, title: string, from: number, seconds: number, lines: string[] = [], status: AgentStep['status'] = 'done'): AgentStep => ({
    id, title, status, startedAt: from, endedAt: status === 'working' ? null : from + seconds * 1000, lines: lines.map((text) => ({ kind: 'text', text })), more: false
  })
  const agent = (id: string, name: string, role: string, rest: Partial<OpenBotAgent>): OpenBotAgent => ({
    id, name, role, avatar: FACES[id] ?? { shape: 'cercle', expression: 'neutre', color: '#3b93f0' }, agent: 'claude', provider: 'claude', state: 'idle', since: 0, task: '', routineId: null, steps: [], next: [], question: null, failure: null, reachable: false, model: 'claude-sonnet-5-5', effort: 'medium', unread: unread.get(id) ?? 0, chatVersion: said * 1000 + routines.size + JSON.stringify(chats.get(id)?.at(-1) ?? 0).length + (chats.get(id)?.length ?? 0), requests: [], ...rest, ...models.get(id)
  })
  const task = (id: string, parentId: string | null, agentId: string, title: string, state: OpenBotTask['state'], rest: Partial<OpenBotTask> = {}): OpenBotTask => ({
    id, parentId, agentId, title, text: `${title}\n\nSay what you did, and what you could not do and why.`, expected: '', state, error: null, after: [], startedAt: null, endedAt: null, tries: 1, ...rest
  })
  const state = (): OpenBotState => {
    const start = began - 4 * MINUTE
    const titles = ['Read the open issues', 'Group them by area', 'Compare with last week', 'Write the summary', 'Post it to the team']
    const at = Math.min(Math.floor(ran / 6), titles.length - 1)
    return {
      status: 'running',
      agents: [
        agent('b-ada', 'Ada', 'Triage', {
          reachable: true, state: 'working', since: start, task: 'Sort the new issues and tell me what matters', routineId: 'r-triage',
          steps: titles.slice(0, at + 1).map((title, i) => step(`ada-${i}`, title, start + i * 50_000, 48, i === 0 ? ['23 open issues', '6 new since yesterday'] : [], i === at ? 'working' : 'done')),
          next: titles.slice(at + 1)
        }),
        agent('b-rex', 'Rex', 'Reviewer', {
          agent: 'codex', provider: 'codex', model: 'gpt-6-luna', state: answered.has('b-rex') ? 'working' : 'needs-input', since: began - 2 * MINUTE, task: 'Review the checkout branch', reachable: true,
          requests: answered.has('b-rex') ? [] : [{
            kind: 'question', id: 'q-rex', questions: [
              { id: 'where', title: 'Comments', text: 'Should I leave comments on the pull request, or only tell you?', detail: null, multiple: false, options: [{ label: 'On the pull request', description: 'Everyone sees them.' }, { label: 'Only tell me', description: 'They stay in this chat.' }] },
              { id: 'areas', title: 'Areas', text: 'Which parts should I look at first?', detail: null, multiple: true, options: [{ label: 'Totals', description: '' }, { label: 'Payment', description: '' }, { label: 'Tests', description: '' }] },
              { id: 'notes', title: 'Notes', text: 'Anything I should know?', detail: 'Such as what changed on purpose.', multiple: false, options: null }
            ]
          }],
          steps: [step('rex-0', 'Read the changes', began - 5 * MINUTE, 40), step('rex-1', 'Run the tests', began - 4 * MINUTE, 70, ['$ npm test', '48 passed'])],
          question: answered.has('b-rex') ? null : 'Should I leave comments on the pull request, or only tell you?'
        }),
        agent('b-mia', 'Mia', 'Research', {
          agent: 'opencode', provider: 'opencode', model: 'opencode/a-model-with-a-long-name-free', state: 'done', since: began - 35 * MINUTE, task: 'Compare three payment providers', steps: [step('mia-0', 'Compare the fees', began - 50 * MINUTE, 600)]
        }),
        agent('b-sol', 'Sol', '', { agent: null, provider: 'grok', state: 'failed', since: began - 3 * 60 * MINUTE, task: 'Draft the release post', failure: 'The provider reached its usage limit.' }),
        agent('b-ivy', 'Ivy', 'Releases', {
          reachable: true, state: answered.has('b-ivy') ? 'working' : 'needs-input', since: began - MINUTE, task: 'Publish the docs', question: answered.has('b-ivy') ? null : 'It has to push the docs branch.',
          requests: answered.has('b-ivy') ? [] : [{
            kind: 'approval', id: 'ap-ivy', about: 'command', command: 'git push origin docs/release-notes --force-with-lease', cwd: '/home/dev/code/acme-docs',
            reason: 'It has to push the docs branch.', folder: null, read: [], write: [], network: true
          }]
        }),
        agent('b-tom', 'Tom', 'Accounts', { reachable: true, state: 'needs-input', since: began - 3 * MINUTE, task: 'Download the invoices', requests: [{ kind: 'elsewhere', id: 'x-tom' }] }),
        agent('b-leo', 'Leo', 'Writer', { reachable: true, ...(sent.has('b-leo') ? { state: 'working', since: deps.now(), task: sent.get('b-leo')! } : {}) }),
        agent('b-kai', 'Kai', 'Data', { agent: 'antigravity', provider: 'antigravity' })
      ],
      routines: [
        {
          id: 'r-triage', name: 'Morning triage', agentId: 'b-ada', agentName: 'Ada', active: true, schedule: 'Weekdays at 09:00', timezone: 'America/Argentina/Buenos_Aires',
          nextRunAt: began + 20 * 60 * MINUTE, lastRun: { status: 'running', startedAt: start, endedAt: null, error: null }
        },
        {
          id: 'r-links', name: 'Check broken links', agentId: 'b-sol', agentName: 'Sol', active: true, schedule: 'Every 6 hours', timezone: 'UTC',
          nextRunAt: began + 3 * 60 * MINUTE, lastRun: { status: 'failed', startedAt: began - 3 * 60 * MINUTE, endedAt: began - 3 * 60 * MINUTE + 9000, error: 'The provider reached its usage limit.' }
        },
        {
          id: 'r-changelog', name: 'Changelog draft', agentId: 'b-leo', agentName: 'Leo', active: true, schedule: 'Every day at 18:00', timezone: 'UTC',
          nextRunAt: began + 5 * 60 * MINUTE, lastRun: { status: 'succeeded', startedAt: began - 19 * 60 * MINUTE, endedAt: began - 19 * 60 * MINUTE + 90_000, error: null }
        },
        { id: 'r-digest', name: 'Friday digest', agentId: 'b-mia', agentName: 'Mia', active: false, schedule: 'Fridays at 17:00', timezone: 'UTC', nextRunAt: null, lastRun: null }
      ].map((routine) => ({ ...routine, ...routines.get(routine.id) }) as OpenBotRoutine),
      channels: [
        {
          id: 'c-launch', name: 'Launch', about: 'Ship the new checkout', members: ['b-rex', 'b-ivy', 'b-ada', 'b-sol', 'b-leo', 'b-mia', 'b-tom', 'b-kai'], leadId: 'b-ivy', at: began - 2 * MINUTE, chatVersion: 1,
          working: ['b-rex', 'b-ada'], unread: unread.get('c-launch') ?? 0,
          tasks: [
            task('k-plan', null, 'b-ivy', 'List what is missing to launch', 'done', { startedAt: began - 1500 * MINUTE, endedAt: began - 1480 * MINUTE }),
            task('k-list', 'k-plan', 'b-mia', 'Read the open issues about the checkout', 'done', { startedAt: began - 1498 * MINUTE, endedAt: began - 1485 * MINUTE }),
            task('k-root', null, 'b-ivy', 'Get the checkout ready to launch', 'waiting', { startedAt: began - 300 * MINUTE, endedAt: began - 298 * MINUTE, expected: 'A checkout that can be launched today, and the note for the team.' }),
            task('k-review', 'k-root', 'b-rex', 'Review the checkout branch and list what blocks the launch', 'done', { startedAt: began - 297 * MINUTE, endedAt: began - 270 * MINUTE, tries: 2 }),
            task('k-fix', 'k-root', 'b-rex', 'Fix the two blockers', 'working', { startedAt: began - 12 * MINUTE, after: ['k-review'], expected: 'Both fixed, each with a test.' }),
            task('k-data', 'k-fix', 'b-ada', 'Find orders that were rounded twice', 'working', { startedAt: began - 5 * MINUTE }),
            task('k-post', 'k-root', 'b-sol', 'Draft the release post', 'failed', { startedAt: began - 200 * MINUTE, endedAt: began - 199 * MINUTE, error: 'The provider reached its usage limit.' }),
            task('k-note', 'k-root', 'b-leo', 'Write the note for the team', 'queued', { after: ['k-fix', 'k-post'], tries: 0 }),
            task('k-video', 'k-root', 'b-gone', 'Record a video of it', 'cancelled', { tries: 0 })
          ]
        },
        { id: 'c-docs', name: 'Docs', about: '', members: ['b-ivy', 'b-mia'], leadId: 'b-mia', at: 0, chatVersion: 1, working: [], tasks: [], unread: 0 }
      ],
      threads: [
        { id: 't-fees', agentId: 'b-mia', title: 'Fees in a table', state: 'working', error: null, at: began - 55 * MINUTE, chatVersion: 1 },
        { id: 't-old', agentId: 'b-sol', title: 'Import of the old customers, second try', state: 'failed', error: 'The file is gone.', at: began - 3990 * MINUTE, chatVersion: 1 }
      ]
    }
  }
  const routine = (agentId: string, routineId: string) => {
    const found = state().routines.find((r) => r.id === routineId && r.agentId === agentId)
    if (!found) throw new HiveError('not-found', 'That routine is gone from OpenBot.')
    return found
  }
  const act = <T>(agentId: string, change: () => T) => deps.reply(() => {
    if (!state().agents.find((a) => a.id === agentId)?.reachable) throw new HiveError('not-found', 'Local scripts is off for this agent in OpenBot.')
    const done = change()
    deps.emit(state())
    return done
  })
  return {
    watch: () => deps.reply(() => {
      timer ??= setInterval(() => {
        ran += 1
        if (ran % 6 === 0 && ran <= 24) deps.emit(state())
      }, 1000)
      return state()
    }),
    unwatch: () => deps.reply(() => {
      if (timer) clearInterval(timer)
      timer = null
    }),
    log: (agentId, stepId) => deps.reply(() => {
      const found = state().agents.find((a) => a.id === agentId)?.steps.find((s) => s.id === stepId)
      if (!found) throw new HiveError('not-found', 'That step is gone.')
      return found.lines
    }),
    chat: (agentId, limit) => deps.reply(() => {
      if (!state().agents.some((a) => a.id === agentId)) throw new HiveError('not-found', 'That agent is gone.')
      const all = chats.get(agentId) ?? []
      return { messages: structuredClone(all.slice(-limit)), more: all.length > limit, readMark: all.length }
    }),
    channel: (id, limit) => deps.reply(() => read(rooms.get(id), limit)),
    thread: (id, limit) => deps.reply(() => read(rooms.get(id), limit)),
    models: () => deps.reply(() => [
      { provider: 'claude', model: 'claude-sonnet-5-5' }, { provider: 'claude', model: 'claude-opus-5-6' }, { provider: 'claude', model: 'claude-haiku-5-5' },
      { provider: 'codex', model: 'gpt-6-luna' }, { provider: 'opencode', model: 'opencode/a-model-with-a-long-name-free' }
    ]),
    setModel: (agentId, { provider, model, effort }) => act(agentId, () => {
      if (/\s|^x/.test(model)) throw new HiveError('conflict', `The model "${model}" is not available. Available models: claude-sonnet-5-5, claude-opus-5-6, claude-haiku-5-5, …`)
      models.set(agentId, { agent: (['claude', 'codex', 'opencode', 'antigravity'] as const).find((id) => id === provider) ?? null, provider, model, effort: effort ?? 'medium' })
    }),
    newChat: (agentId) => act(agentId, () => {
      if (state().agents.find((a) => a.id === agentId)?.state === 'working') throw new HiveError('conflict', 'Wait until it ends what it does and what is in its queue.')
      chats.set(agentId, [...(chats.get(agentId) ?? []), { ...line('new-chat', 0, 'The context was cleared. A new chat starts here.'), at: deps.now() }])
    }),
    markRead: (agentId) => deps.reply(() => {
      if (unread.delete(agentId)) deps.emit(state())
    }),
    open: () => deps.reply(() => undefined),
    answer: (agentId) => act(agentId, () => void answered.add(agentId)),
    decide: (agentId) => act(agentId, () => void answered.add(agentId)),
    send: (agentId, text) => act(agentId, () => {
      const busy = state().agents.find((a) => a.id === agentId)?.state === 'working'
      const message = { ...line('user', 0, text), at: deps.now(), status: busy ? 'queued' as const : 'sent' as const, deliveryId: `d-${said}` }
      chats.set(agentId, [...(chats.get(agentId) ?? []), message])
      if (busy) return message.deliveryId
      sent.set(agentId, text)
      setTimeout(() => {
        chats.set(agentId, [...chats.get(agentId)!, { ...line('agent', 0, `You said: ${text}`), at: deps.now() }])
        unread.set(agentId, (unread.get(agentId) ?? 0) + 1)
        sent.delete(agentId)
        deps.emit(state())
      }, 2500)
      return message.deliveryId
    }),
    delivery: (agentId, deliveryId) => deps.reply(() => {
      const message = chats.get(agentId)?.find((m) => m.deliveryId === deliveryId)
      if (!message) throw new HiveError('not-found', 'OpenBot does not have that message.')
      return { status: message.status === 'sent' ? 'done' as const : message.status, error: message.error }
    }),
    runRoutine: (agentId, routineId) => act(agentId, () => {
      const { lastRun, name } = routine(agentId, routineId)
      if (lastRun && !lastRun.endedAt) throw new HiveError('conflict', 'That routine is already running.')
      const run = { status: 'running' as const, startedAt: deps.now(), endedAt: null, error: null }
      const change = (now: OpenBotRoutine['lastRun']) => {
        routines.set(routineId, { ...routines.get(routineId), lastRun: now })
        chats.set(agentId, (chats.get(agentId) ?? []).map((m) => (m.run?.id === id ? { ...m, run: { ...m.run, ...now } } : m)))
      }
      const id = `run-${++said}`
      chats.set(agentId, [...(chats.get(agentId) ?? []), { ...line('user', 0, `Do ${name}`), at: deps.now(), by: name, run: { ...run, id, routineId, routine: name } }])
      change(run)
      setTimeout(() => {
        chats.set(agentId, [...chats.get(agentId)!, { ...line('agent', 0, 'All in order.'), at: deps.now() }])
        unread.set(agentId, (unread.get(agentId) ?? 0) + 1)
        change({ ...run, status: 'succeeded', endedAt: deps.now() })
        deps.emit(state())
      }, 4000)
    }),
    setRoutineActive: (agentId, routineId, active) => act(agentId, () => {
      routine(agentId, routineId)
      routines.set(routineId, { ...routines.get(routineId), active, nextRunAt: active ? deps.now() + 60 * MINUTE : null })
    })
  }
}
