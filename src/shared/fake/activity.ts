import { HiveError, type AgentActivity, type AgentQuestion, type AgentStep, type HiveApi, type StepLine, type TerminalInfo } from '../contract'

type Script = { title: string; seconds: number; lines: string[] }[]
type Part = { id: string; title: string; script: Script; parentId?: string; ran: number; startedAt: number; failure?: string; question?: AgentQuestion }

const toLine = (text: string): StepLine => ({ kind: text.startsWith('+ ') ? 'add' : text.startsWith('- ') ? 'remove' : 'text', text })
const TESTS = ['$ npm test -- cart', ...Array.from({ length: 12 }, (_, i) => `pass  cart case ${i + 1}`)]

const SCRIPTS: Record<string, { script: Script; ran: number; helpers?: Omit<Part, 'startedAt'>[]; question?: AgentQuestion }> = {
  'Round totals after tax': {
    ran: 23,
    script: [
      { title: 'Find where totals are rounded', seconds: 8, lines: ['$ rg "round(" src/cart', 'totals.ts:14', 'totals.ts:22'] },
      { title: 'Read totals.ts', seconds: 7, lines: [] },
      { title: 'Edit totals.ts', seconds: 40, lines: ['- items.map((i) => round(i.price * rate))', '+ round(subtotal * rate)'] }
    ],
    helpers: [
      { id: 'review', title: 'Review', ran: 99, script: [{ title: 'Read totals.ts', seconds: 9, lines: [] }, { title: 'Search cartTotal', seconds: 11, lines: ['2 files'] }] },
      { id: 'tests', title: 'Tests', ran: 4, script: [{ title: 'Run cart tests', seconds: 20, lines: TESTS }, { title: 'Run invoice tests', seconds: 30, lines: ['$ npm test -- invoice'] }] }
    ]
  },
  'Review checkout tests': { ran: 99, script: [{ title: 'Read checkout.test.ts', seconds: 12, lines: [] }, { title: 'Run checkout tests', seconds: 18, lines: TESTS }] },
  'Build the checkout summary': {
    ran: 14,
    script: [{ title: 'Read page.tsx', seconds: 6, lines: [] }, { title: 'Read totals.ts', seconds: 8, lines: [] }, { title: 'Write summary.tsx', seconds: 12, lines: ['+ <Row label="Items" />', '+ <Row label="Total" />'] }],
    question: {
      id: 'q-tax', text: 'Should the summary show tax as its own line, or include it in the total?', answerable: true,
      options: [{ label: 'Own line', description: 'Tax gets its own row.' }, { label: 'Include in total', description: 'One total, tax included.' }]
    }
  }
}

/** Steps that move while something watches, so the view has the same life it has with real agents. */
export function fakeActivity(deps: {
  terminals: () => TerminalInfo[]; now: () => number; reply: <T>(body: () => T) => Promise<T>
  emit: (activities: AgentActivity[]) => void; answered: (terminalId: string) => void; finished: (terminalId: string) => void
}): HiveApi['activity'] {
  const parts = new Map<string, Part[]>()
  let timer: ReturnType<typeof setInterval> | null = null

  const partsOf = (terminal: TerminalInfo): Part[] => {
    const known = parts.get(terminal.id)
    if (known) return known
    const seed = SCRIPTS[terminal.title]
    const startedAt = deps.now() - (seed?.ran ?? 0) * 1000
    const made: Part[] = [
      { id: terminal.id, title: terminal.title, script: seed?.script ?? [], ran: seed?.ran ?? 0, startedAt, ...(seed?.question ? { question: seed.question } : {}) },
      ...(seed?.helpers ?? []).map((helper) => ({ ...helper, id: `${terminal.id}/${helper.id}`, parentId: terminal.id, startedAt: deps.now() - helper.ran * 1000 }))
    ]
    parts.set(terminal.id, made)
    return made
  }
  const total = (part: Part) => part.script.reduce((sum, step) => sum + step.seconds, 0)
  const steps = (part: Part, full = false): AgentStep[] => {
    let from = 0
    return part.script.flatMap((step, i) => {
      const start = from
      from += step.seconds
      // It is waiting for an answer, so nothing after this has begun.
      if (part.ran < start || (part.question && part.ran <= start)) return []
      const done = part.ran >= from
      const lines = (done ? step.lines : step.lines.slice(0, 2)).map(toLine)
      return [{
        id: `${part.id}:${i}`, title: step.title, status: done ? 'done' as const : 'working' as const, startedAt: part.startedAt + start * 1000,
        endedAt: done ? part.startedAt + from * 1000 : null, lines: full ? lines : lines.slice(-6), more: lines.length > 6
      }]
    })
  }
  const current = (): AgentActivity[] => deps.terminals().flatMap((terminal) => {
    const { agent } = terminal
    if (!agent) return []
    return partsOf(terminal).map((part) => {
      const state = part.parentId ? (part.ran >= total(part) ? 'done' as const : 'working' as const) : agent.state
      return {
        id: part.id, terminalId: terminal.id, worktreeId: terminal.worktreeId, parentId: part.parentId ?? null, agent: agent.id, title: part.parentId ? part.title : terminal.title,
        state, since: part.parentId ? part.startedAt : agent.since, steps: steps(part), next: [], question: part.question ?? null, failure: part.failure ?? null
      }
    })
  })
  const tick = () => {
    for (const terminal of deps.terminals()) for (const part of partsOf(terminal)) {
      const working = part.parentId ? part.ran < total(part) : terminal.agent?.state === 'working' && !part.question && part.script.length > 0
      if (!working) continue
      part.ran += 1
      if (!part.parentId && part.ran >= total(part)) deps.finished(terminal.id)
    }
    deps.emit(current())
  }
  const find = (id: string): Part => {
    const part = [...parts.values()].flat().find((p) => p.id === id)
    if (!part) throw new HiveError('not-found', 'That agent is gone.')
    return part
  }
  return {
    watch: () => deps.reply(() => {
      timer ??= setInterval(tick, 1000)
      return current()
    }),
    unwatch: () => deps.reply(() => {
      if (timer) clearInterval(timer)
      timer = null
    }),
    log: (activityId, stepId) => deps.reply(() => {
      const step = steps(find(activityId), true).find((s) => s.id === stepId)
      if (!step) throw new HiveError('not-found', 'That step is gone.')
      return step.lines
    }),
    answer: (activityId, questionId, option) => deps.reply(() => {
      const part = find(activityId)
      if (part.question?.id !== questionId || !part.question.options[option]) throw new HiveError('invalid', 'That question is no longer open.')
      delete part.question
      deps.answered(activityId)
      deps.emit(current())
    })
  }
}
