import { HiveError, type AgentStep, type HiveApi, type OpenBotAgent, type OpenBotState } from '../contract'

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

  const step = (id: string, title: string, from: number, seconds: number, lines: string[] = [], status: AgentStep['status'] = 'done'): AgentStep => ({
    id, title, status, startedAt: from, endedAt: status === 'working' ? null : from + seconds * 1000, lines: lines.map((text) => ({ kind: 'text', text })), more: false
  })
  const agent = (id: string, name: string, role: string, rest: Partial<OpenBotAgent>): OpenBotAgent => ({
    id, name, role, avatar: FACES[id] ?? { shape: 'cercle', expression: 'neutre', color: '#3b93f0' }, agent: 'claude', provider: 'claude', state: 'idle', since: 0, task: '', routineId: null, steps: [], next: [], question: null, failure: null, reachable: false, requests: [], ...rest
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
          agent: 'codex', provider: 'codex', state: answered.has('b-rex') ? 'working' : 'needs-input', since: began - 2 * MINUTE, task: 'Review the checkout branch', reachable: true,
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
          agent: 'opencode', provider: 'opencode', state: 'done', since: began - 35 * MINUTE, task: 'Compare three payment providers', steps: [step('mia-0', 'Compare the fees', began - 50 * MINUTE, 600)]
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
        { id: 'r-digest', name: 'Friday digest', agentId: 'b-mia', agentName: 'Mia', active: false, schedule: 'Fridays at 17:00', timezone: 'UTC', nextRunAt: null, lastRun: null }
      ]
    }
  }
  const act = (agentId: string, change: () => void) => deps.reply(() => {
    if (!state().agents.find((a) => a.id === agentId)?.reachable) throw new HiveError('not-found', 'Local scripts is off for this agent in OpenBot.')
    change()
    deps.emit(state())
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
    open: () => deps.reply(() => undefined),
    answer: (agentId) => act(agentId, () => answered.add(agentId)),
    decide: (agentId) => act(agentId, () => answered.add(agentId)),
    send: (agentId, text) => act(agentId, () => sent.set(agentId, text))
  }
}
