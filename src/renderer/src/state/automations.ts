import { watchSnapshot, type LoadFailure } from './snapshot'
import { create } from 'zustand'
import type { AutomationInput, AutomationsState, AutomationTrigger } from '@shared/contract'
import { hive } from '../api'
import { serviceName } from '../components/ServiceMark'
import { data } from './data'
import { adoptTerminal } from './layout'

export const useAutomations = create<AutomationsState & { loaded: boolean; failure: LoadFailure | null }>(() => ({ automations: [], runs: [], loaded: false, failure: null }))
export function connectAutomations() {
  const take = (state: AutomationsState) => {
    useAutomations.setState({ ...state, loaded: true, failure: null })
    // A run opens its terminal in the main process, so a worktree already on screen has to be told.
    for (const run of state.runs) if (run.worktreeId && run.terminalId) adoptTerminal(run.worktreeId, run.terminalId)
  }
  return watchSnapshot<AutomationsState>(
    listener => hive.on('automations.changed', listener),
    () => hive.automations.list(),
    take,
    failure => useAutomations.setState({ failure })
  )
}

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const two = (n: number) => String(n).padStart(2, '0')
export const clock = (hour: number, minute: number) => `${two(hour)}:${two(minute)}`
export function describeTrigger(t: AutomationTrigger): string {
  if (t.kind === 'inbox') {
    const what = t.item === 'pull' ? 'pull request' : t.item === 'issue' ? 'issue' : 'item'
    return `New ${what} in ${t.provider ? serviceName(t.provider) : 'the inbox'}`
  }
  if (t.every === 'hour') return `Every hour at :${two(t.minute)}`
  const when = { day: 'Every day', weekday: 'Weekdays', week: `${DAYS[t.day]}s` }[t.every]
  return `${when} at ${clock(t.hour, t.minute)}`
}

const at = (every: 'day' | 'weekday' | 'week', hour: number, day = 1): AutomationTrigger => ({ kind: 'schedule', every, hour, minute: 0, day })
export const DEFAULT_TRIGGER = at('weekday', 9)
type Template = Pick<AutomationInput, 'name' | 'prompt' | 'place' | 'trigger'> & { about: string }
export const TEMPLATES: Template[] = [
  {
    name: 'Review new pull requests', about: 'A first read of each one, as soon as you are asked.', place: 'new-worktree',
    trigger: { kind: 'inbox', provider: 'github', item: 'pull' },
    prompt: 'Review this pull request. Read its diff and the code around it. Look for bugs, regressions, missing tests and security problems. Report blockers first, each with file, line and how it fails, then suggestions. Do not comment on style. Do not post anything or change the branch: write the review here.'
  },
  {
    name: 'Start on new issues', about: 'Finds the cause and proposes a fix in its own worktree.', place: 'new-worktree',
    trigger: { kind: 'inbox', provider: null, item: 'issue' },
    prompt: 'Look into this issue. Find the code involved and explain the cause. If the fix is small and clear, make it with a test and leave it uncommitted for me to review. If not, write a short plan and the questions you have.'
  },
  {
    name: 'Find bugs in recent commits', about: 'Checks what changed since yesterday.', place: 'new-worktree', trigger: at('weekday', 9),
    prompt: 'Read the commits of the last day in this repository and look for serious bugs: wrong logic, lost data, race conditions, errors that are hidden. Report only what you can show in the current code. Fix what is clearly safe and local, and leave it uncommitted. Finish with a short summary.'
  },
  {
    name: 'Add missing tests', about: 'Covers the risky parts of recent work.', place: 'new-worktree', trigger: at('week', 10, 3),
    prompt: 'Find important behaviour changed in the last week that no test covers. Add tests for it in the style this project already uses, and run them. Do not change production code unless a test shows a real bug. Summarise what you added and what is still uncovered.'
  },
  {
    name: 'Check dependencies', about: 'Known vulnerabilities and abandoned packages.', place: 'new-worktree', trigger: at('week', 10, 1),
    prompt: "Check this project's dependencies with the audit tool of its package manager. For each real problem say what it affects here and the smallest update that fixes it. Apply only safe patch updates, run the tests, and leave the result uncommitted."
  },
  {
    name: 'Weekly summary', about: 'What was done, in plain words.', place: 'checkout', trigger: at('week', 17, 5),
    prompt: 'Summarise the work of this week in this repository from its commits: what was added, what was fixed and what is still open. Keep it under 200 words, for someone who does not read code. Do not change any file.'
  }
]

export function newDraft(template?: Template): AutomationInput {
  const { projects, ui, agents, settings } = data()
  const project = projects.find((p) => p.worktrees.some((w) => w.id === ui?.activeWorktreeId)) ?? projects[0]
  const usable = agents.filter((a) => a.binaryPath && settings.agents[a.id].enabled)
  const { name, prompt, place, trigger } = template ?? { name: '', prompt: '', place: 'new-worktree' as const, trigger: DEFAULT_TRIGGER }
  return {
    name, prompt, trigger, enabled: true,
    place: project?.isGitRepo ? place : 'checkout',
    projectId: project?.id ?? '',
    harnessId: null, agentId: (usable.find((a) => a.id === settings.agents.default) ?? usable[0])?.id ?? 'claude'
  }
}
