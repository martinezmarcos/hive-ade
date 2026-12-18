import { HiveError, type AgentStep, type HiveApi, type OpenBotAgent, type OpenBotState } from '../contract'

const MINUTE = 60_000

/** One agent works while something watches. The others show each state a view has to draw. */
export function fakeOpenBot(deps: { now: () => number; reply: <T>(body: () => T) => Promise<T>; emit: (state: OpenBotState) => void }): HiveApi['openbot'] {
  const began = deps.now()
  let timer: ReturnType<typeof setInterval> | null = null
  let ran = 0

  const step = (id: string, title: string, from: number, seconds: number, lines: string[] = [], status: AgentStep['status'] = 'done'): AgentStep => ({
    id, title, status, startedAt: from, endedAt: status === 'working' ? null : from + seconds * 1000, lines: lines.map((text) => ({ kind: 'text', text })), more: false
  })
  const agent = (id: string, name: string, role: string, rest: Partial<OpenBotAgent>): OpenBotAgent => ({
    id, name, role, agent: 'claude', provider: 'claude', state: 'idle', since: 0, task: '', routineId: null, steps: [], next: [], question: null, failure: null, ...rest
  })
  const state = (): OpenBotState => {
    const start = began - 4 * MINUTE
    const titles = ['Read the open issues', 'Group them by area', 'Compare with last week', 'Write the summary', 'Post it to the team']
    const at = Math.min(Math.floor(ran / 6), titles.length - 1)
    return {
      status: 'running',
      agents: [
        agent('b-ada', 'Ada', 'Triage', {
          state: 'working', since: start, task: 'Sort the new issues and tell me what matters', routineId: 'r-triage',
          steps: titles.slice(0, at + 1).map((title, i) => step(`ada-${i}`, title, start + i * 50_000, 48, i === 0 ? ['23 open issues', '6 new since yesterday'] : [], i === at ? 'working' : 'done')),
          next: titles.slice(at + 1)
        }),
        agent('b-rex', 'Rex', 'Reviewer', {
          agent: 'codex', provider: 'codex', state: 'needs-input', since: began - 2 * MINUTE, task: 'Review the checkout branch',
          steps: [step('rex-0', 'Read the changes', began - 5 * MINUTE, 40), step('rex-1', 'Run the tests', began - 4 * MINUTE, 70, ['$ npm test', '48 passed'])],
          question: 'Should I leave comments on the pull request, or only tell you?'
        }),
        agent('b-mia', 'Mia', 'Research', {
          agent: 'opencode', provider: 'opencode', state: 'done', since: began - 35 * MINUTE, task: 'Compare three payment providers', steps: [step('mia-0', 'Compare the fees', began - 50 * MINUTE, 600)]
        }),
        agent('b-sol', 'Sol', '', { agent: null, provider: 'grok', state: 'failed', since: began - 3 * 60 * MINUTE, task: 'Draft the release post', failure: 'The provider reached its usage limit.' }),
        agent('b-leo', 'Leo', 'Writer', {}),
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
    open: () => deps.reply(() => undefined)
  }
}
