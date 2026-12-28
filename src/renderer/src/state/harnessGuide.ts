import { HARNESS_PRESETS, type HarnessInput } from '@shared/contract'
import { checkCount, harnessDraft } from './harnessRules'

export type Goal = {
  preset: string
  title: string
  detail: string
  /** A first message, to show how to ask. */
  example: string
  /** Whether what the project already runs has to pass. Not for one that leaves failing tests, or that changes no code. */
  checked: boolean
}
export const GOALS: Goal[] = [
  { preset: 'ship-change', title: 'Make a change', detail: 'It is built, reviewed and tried out before you see it.', example: 'Add a dark mode to the settings page', checked: true },
  { preset: 'bug-fixer', title: 'Fix a bug', detail: 'It reproduces it first, then fixes only its cause.', example: 'The total is wrong when an order has a discount', checked: true },
  { preset: 'deep-review', title: 'Review a change', detail: 'Several agents look for problems, and another one doubts them.', example: 'Review my uncommitted changes', checked: false },
  { preset: 'qa-analyst', title: 'Find what is broken', detail: 'It tries to break things, and leaves a test for each bug.', example: 'Test the sign-up form', checked: false },
  { preset: 'data-analyst', title: 'Answer a question with data', detail: 'You get the numbers, and how it got them.', example: 'Which products sold best this month? The data is in sales.csv', checked: false },
  { preset: 'docs-writer', title: 'Write documentation', detail: 'It takes everything from the code, and runs the examples.', example: 'Write how to install this project', checked: false }
]

export const presetOf = (goal: Goal): HarnessInput => HARNESS_PRESETS.find(p => p.id === goal.preset)!.input

/** The files that say how a project checks itself. */
export const CHECK_FILES = ['package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml', 'Makefile']

/** What a project can run to check itself, from the names in its root and the text of `CHECK_FILES`. */
export function findChecks(names: string[], texts: Record<string, string>): string[] {
  const found: string[] = []
  if (texts['package.json']) {
    let scripts: Record<string, unknown> = {}
    try { scripts = Object(JSON.parse(texts['package.json']).scripts) } catch { /* Half written: nothing to offer. */ }
    const has = (file: string) => names.includes(file)
    const runner = has('pnpm-lock.yaml') ? 'pnpm run' : has('yarn.lock') ? 'yarn run' : has('bun.lock') || has('bun.lockb') ? 'bun run' : 'npm run'
    // One that watches never ends, and what npm writes in a new project always fails.
    const useful = (name: string) => typeof scripts[name] === 'string' && !/--watch(?!=false|All=false)|no test specified/.test(scripts[name] as string)
    found.push(...['check', 'typecheck', 'lint', 'test'].filter(useful).map(name => `${runner} ${name}`))
  }
  if (texts['Cargo.toml']) found.push('cargo test')
  if (texts['go.mod']) found.push('go test ./...')
  if (/pytest/.test(texts['pyproject.toml'] ?? '')) found.push('pytest')
  if (/^test\s*:(?!=)/m.test(texts['Makefile'] ?? '')) found.push('make test')
  return found
}

/** `check` is usually the others together. */
export function suggestedChecks(found: string[], goal: Goal): string[] {
  if (!goal.checked) return []
  return found.some(c => c.endsWith(' check')) ? found.filter(c => !/ (typecheck|lint|test)$/.test(c) || !/^(npm|pnpm|yarn|bun) /.test(c)) : found
}

export function guideDraft(goal: Goal, projectId: string | null, chosen: string[], own: string): HarnessInput {
  return { ...harnessDraft(presetOf(goal)), projectId, checks: [...chosen, own.trim()].filter(Boolean).join('\n') }
}

/** What will happen, in the order it happens. */
export function guideSummary(draft: HarnessInput): string[] {
  const checks = checkCount(draft.checks)
  return [
    draft.members.length ? `You talk with the lead. It calls ${draft.members.map(m => m.name).join(', ').replace(/, ([^,]*)$/, ' and $1')} when it helps.` : 'You talk with it as with any agent. It already knows its role.',
    checks ? `When files change, Hive runs ${checks === 1 ? 'your check' : `your ${checks} checks`}. If something fails, the agent gets it back, up to ${draft.retries} times.` : 'Hive checks nothing by itself. You can add checks later.',
    ...(draft.connectors ? [] : ['It starts without your connectors, such as Gmail, to spend fewer tokens. You can turn them on later.']),
    'Hive tells you when it is done or needs you.'
  ]
}
