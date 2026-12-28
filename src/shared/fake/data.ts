import { INBOX_PROVIDERS } from '../contract'
import type {
  Account, AccountUsage, AgentInfo, Card, GitBranch, GitCommit, GitStatus, InboxItem, InboxState, Project, StatsState, Worktree
} from '../contract'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

const worktree = (id: string, projectId: string, path: string, name: string, branch: string | null, counts?: [number, number, number]): Worktree => ({
  id, projectId, name, path, branch,
  isPrimary: !path.includes('.hive-worktrees'),
  changes: counts ? { files: counts[0], additions: counts[1], deletions: counts[2] } : null
})

export const fakeProjects = (): Project[] => [
  {
    id: 'p-shop', name: 'acme-shop', path: '/home/dev/code/acme-shop', isGitRepo: true, color: '#4c9df8', collapsed: false,
    worktrees: [
      worktree('w-shop-main', 'p-shop', '/home/dev/code/acme-shop', 'acme-shop', 'main', [6, 949, 10]),
      worktree('w-shop-checkout', 'p-shop', '/home/dev/code/.hive-worktrees/checkout-flow', 'checkout-flow', 'feature/checkout-flow', [3, 120, 41]),
      worktree('w-shop-tax', 'p-shop', '/home/dev/code/.hive-worktrees/eu-tax-rules', 'eu-tax-rules', 'fix/eu-tax-rules-for-digital-goods', [0, 0, 0])
    ]
  },
  {
    id: 'p-api', name: 'payments-api', path: '/home/dev/code/payments-api', isGitRepo: true, color: '#f0a35e', collapsed: false,
    worktrees: [worktree('w-api-main', 'p-api', '/home/dev/code/payments-api', 'payments-api', 'main', [1, 8, 2])]
  },
  {
    id: 'p-notes', name: 'notes', path: '/home/dev/notes', isGitRepo: false, color: null, collapsed: true,
    worktrees: [worktree('w-notes', 'p-notes', '/home/dev/notes', 'notes', null)]
  }
]

export const fakeAgents = (): AgentInfo[] => [
  { id: 'claude', name: 'Claude Code', binaryPath: '/usr/bin/claude', version: '2.1.0', installHint: 'npm install -g @anthropic-ai/claude-code' },
  { id: 'codex', name: 'Codex', binaryPath: '/usr/bin/codex', version: '0.177.0', installHint: 'npm install -g @openai/codex' },
  { id: 'antigravity', name: 'Antigravity', binaryPath: null, version: null, installHint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' },
  { id: 'opencode', name: 'OpenCode', binaryPath: '/usr/bin/opencode', version: '2.5.0', installHint: 'npm install -g opencode-ai' }
]

export const fakeAccounts = (): Account[] => [
  { id: 'a-claude-1', provider: 'claude', label: 'Personal', email: 'dev@example.com', plan: 'Max', kind: 'system', active: true, status: 'signed-in' },
  { id: 'a-claude-2', provider: 'claude', label: 'Work', email: 'dev@acme.example', plan: 'Team', kind: 'managed', active: false, status: 'signed-in' },
  { id: 'a-codex-1', provider: 'codex', label: 'dev@example.com', email: 'dev@example.com', plan: 'Plus', kind: 'system', active: true, status: 'signed-in' },
  { id: 'a-agy-1', provider: 'antigravity', label: 'dev@example.com', email: 'dev@example.com', plan: null, kind: 'managed', active: true, status: 'signed-out' }
]

export const fakeUsage = (now: number): AccountUsage[] => [
  {
    accountId: 'a-claude-1', provider: 'claude', status: 'ok', updatedAt: now - 2 * MINUTE, message: null,
    windows: [
      { id: '5h', label: '5h', usedPercent: 42, resetsAt: now + 2 * HOUR + 48 * MINUTE },
      { id: 'week', label: 'Week', usedPercent: 59, resetsAt: now + 4 * DAY + 6 * HOUR }
    ]
  },
  {
    accountId: 'a-claude-2', provider: 'claude', status: 'ok', updatedAt: now - 4 * MINUTE, message: null,
    windows: [
      { id: '5h', label: '5h', usedPercent: 96, resetsAt: now + 22 * MINUTE },
      { id: 'week', label: 'Week', usedPercent: 81, resetsAt: now + DAY }
    ]
  },
  {
    accountId: 'a-codex-1', provider: 'codex', status: 'error', updatedAt: now - 3 * HOUR, message: 'Could not reach the Codex app server.',
    windows: [
      { id: '5h', label: '5h', usedPercent: 18, resetsAt: now + HOUR },
      { id: 'week', label: 'Week', usedPercent: 63, resetsAt: null }
    ]
  },
  { accountId: 'a-agy-1', provider: 'antigravity', status: 'unavailable', windows: [], updatedAt: null, message: 'Sign in to see usage.' }
]

export const fakeFiles = (): Map<string, string> =>
  new Map([
    ['README.md', '# Acme Shop\n\nStorefront and checkout.\n\n- `npm run dev` starts it\n- `npm test` runs the tests\n'],
    ['package.json', '{\n  "name": "acme-shop",\n  "type": "module",\n  "scripts": {\n    "dev": "vite",\n    "typecheck": "tsc --noEmit",\n    "test": "vitest run"\n  }\n}\n'],
    ['.gitignore', 'node_modules\ndist\n'],
    ['src/main.ts', "import { createApp } from './app'\n\ncreateApp().listen(3000)\n"],
    ['src/app.ts', "export function createApp() {\n  return { listen: (port: number) => console.log('listening on', port) }\n}\n"],
    ['src/checkout/total.ts', 'export type Line = { price: number; quantity: number }\n\nexport function total(lines: Line[], taxRate = 0): number {\n  const net = lines.reduce((sum, line) => sum + line.price * line.quantity, 0)\n  return Math.round(net * (1 + taxRate))\n}\n'],
    ['src/checkout/total.test.ts', "import { total } from './total'\n\ntest('adds tax', () => expect(total([{ price: 100, quantity: 2 }], 0.21)).toBe(242))\n"],
    ['src/checkout/a-component-with-a-very-long-file-name-to-test-truncation.tsx', 'export const Long = () => null\n']
  ])

export const fakeGitStatus = (): GitStatus => ({
  branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1, operation: null,
  staged: [{ path: 'src/checkout/total.ts', previousPath: null, status: 'modified', additions: 4, deletions: 2 }],
  unstaged: [
    { path: 'src/app.ts', previousPath: null, status: 'modified', additions: 12, deletions: 3 },
    { path: 'src/checkout/total.test.ts', previousPath: null, status: 'untracked', additions: 3, deletions: 0 },
    { path: 'src/legacy/cart.ts', previousPath: null, status: 'deleted', additions: 0, deletions: 88 }
  ]
})

export const fakeBranches = (now: number): GitBranch[] => [
  { name: 'main', isRemote: false, isCurrent: true, upstream: 'origin/main', worktreeId: 'w-shop-main', lastCommitAt: now - 20 * MINUTE },
  { name: 'feature/checkout-flow', isRemote: false, isCurrent: false, upstream: null, worktreeId: 'w-shop-checkout', lastCommitAt: now - 3 * HOUR },
  { name: 'fix/eu-tax-rules-for-digital-goods', isRemote: false, isCurrent: false, upstream: null, worktreeId: 'w-shop-tax', lastCommitAt: now - DAY },
  { name: 'spike/new-cart', isRemote: false, isCurrent: false, upstream: null, worktreeId: null, lastCommitAt: now - 9 * DAY },
  { name: 'origin/main', isRemote: true, isCurrent: false, upstream: null, worktreeId: null, lastCommitAt: now - HOUR }
]

const SUBJECTS = [
  'Round totals after tax', 'Add checkout summary', 'Merge checkout spike', 'Fix cart badge count', 'Try optimistic cart updates',
  'Cache product lookups', 'Bump dependencies', 'Split app and server', 'Add product page', 'Initial commit'
]
/** Includes one merge, so a graph has something to draw. Newest first. */
export const fakeLog = (now: number): GitCommit[] => {
  const hash = (i: number) => (i + 1).toString(16).padStart(2, '0').repeat(20)
  return SUBJECTS.map((subject, i) => ({
    hash: hash(i), shortHash: hash(i).slice(0, 7), subject, body: '', author: i % 3 ? 'Dev' : 'Sam',
    parents: i === SUBJECTS.length - 1 ? [] : i === 2 ? [hash(3), hash(4)] : i === 3 ? [hash(5)] : [hash(i + 1)],
    authoredAt: now - (i + 1) * 5 * HOUR,
    refs: i === 0 ? ['main'] : i === 2 ? ['origin/main'] : []
  }))
}

export function fakeInbox(now: number): InboxState {
  const hour = 3_600_000
  const item = (provider: InboxItem['provider'], key: string, title: string, place: string, age: number, rest: Partial<InboxItem> = {}): InboxItem => ({
    id: `${provider}:${key}`, provider, kind: 'issue', key, title, url: 'https://example.com', state: 'Open', place, author: 'Maya', labels: [],
    draft: false, reason: 'assigned', updatedAt: now - age * hour, unread: age < 5, ...rest
  })
  return {
    connections: INBOX_PROVIDERS.map((provider) => ({
      provider, connected: provider !== 'azure' && provider !== 'gitlab', account: provider === 'github' ? 'dev' : 'Dev', site: null, remembered: true, error: null
    })),
    items: [
      item('github', '#128', 'Round tax once per order', 'acme/shop', 0.2, { kind: 'pull', reason: 'review', labels: ['checkout'] }),
      item('linear', 'ENG-42', 'Checkout total is off by one cent', 'Payments', 1, { state: 'In Progress', labels: ['bug'] }),
      item('jira', 'OPS-7', 'Rotate the staging certificates', 'Operations', 4, { state: 'To Do' }),
      item('github', '#121', 'Empty cart shows a spinner forever', 'acme/shop', 26, { labels: ['bug', 'good first issue'] }),
      item('linear', 'ENG-39', 'Write the migration guide', 'Docs', 80, { state: 'Todo' })
    ],
    refreshing: false,
    refreshedAt: now
  }
}

/** Sixty days of believable spend, with a quiet weekend and one model without a price. */
export function fakeStats(now: number): StatsState {
  const day = (at: number) => {
    const d = new Date(at)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  // Seeded, so screenshots stay the same between reloads.
  let seed = 7
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const places = [
    { projectId: 'p-shop', folder: '/home/dev/code/acme-shop' },
    { projectId: 'p-shop', folder: '/home/dev/code/acme-shop-worktrees/checkout-flow' },
    { projectId: 'p-api', folder: '/home/dev/code/payments-api' },
    { projectId: null, folder: '/home/dev/scratch' },
    { projectId: null, folder: '/home/dev/OpenBot/Agents/ada' }
  ]
  const models: { provider: 'claude' | 'codex' | 'opencode'; model: string; accountId: string | null; perM: [number, number, number, number]; weight: number }[] = [
    { provider: 'claude', model: 'claude-opus-5-5', accountId: 'a-claude-1', perM: [4, 20, 0.2, 5], weight: 1 },
    { provider: 'claude', model: 'claude-opus-5-5', accountId: 'a-claude-2', perM: [4, 20, 0.2, 5], weight: 0.6 },
    { provider: 'claude', model: 'claude-sonnet-5-5', accountId: 'a-claude-1', perM: [2, 10, 0.1, 2.5], weight: 0.4 },
    { provider: 'claude', model: 'claude-haiku-5-5', accountId: null, perM: [0.5, 2.5, 0.05, 0.6], weight: 0.3 },
    { provider: 'codex', model: 'gpt-6-sol', accountId: 'a-codex-1', perM: [2, 10, 0.2, 2.5], weight: 0.5 },
    { provider: 'codex', model: 'gpt-6.3-nova', accountId: 'a-codex-1', perM: [0, 0, 0, 0], weight: 0.1 },
    { provider: 'opencode', model: 'deepseek-v4.1-flash-free', accountId: null, perM: [0, 0, 0, 0], weight: 0.2 }
  ]
  const spend: StatsState['spend'] = []
  const activity: StatsState['activity'] = []
  const sessions: StatsState['sessions'] = []
  for (let back = 59; back >= 0; back--) {
    const at = now - back * DAY
    const weekend = [0, 6].includes(new Date(at).getDay())
    const busy = (weekend ? 0.25 : 1) * (0.6 + random())
    for (const m of models)
      for (const place of places) {
        if (random() > m.weight * 0.9) continue
        const scale = busy * m.weight * (place.projectId ? 1 : 0.3)
        const input = Math.round(2_000 * scale * random())
        const output = Math.round(180_000 * scale * random())
        const cacheRead = Math.round(9_000_000 * scale * random())
        const cacheWrite = Math.round(400_000 * scale * random())
        const messages = Math.max(1, Math.round(260 * scale * random()))
        const [i, o, r, w] = m.perM
        const cost = (input * i + output * o + cacheRead * r + cacheWrite * w) / 1_000_000
        spend.push({ day: day(at), provider: m.provider, model: m.model, accountId: m.accountId, ...place, input, output, cacheRead, cacheWrite, messages, cost, openbot: place.folder.includes('/OpenBot/') })
        if (back < 14 && random() > 0.4)
          sessions.push({
            id: `s-${back}-${sessions.length}`, provider: m.provider, model: m.model, accountId: m.accountId, ...place,
            branch: place.folder.endsWith('checkout-flow') ? 'feature/checkout-flow' : 'main',
            start: at - 3 * HOUR, end: at - 3 * HOUR + Math.round(random() * 2 * HOUR),
            input, output, cacheRead, cacheWrite, messages, cost, openbot: place.folder.includes('/OpenBot/')
          })
      }
    for (const projectId of ['p-shop', 'p-api', null])
      for (const [agentId, accountId] of [['claude', 'a-claude-1'], ['claude', 'a-claude-2'], ['codex', 'a-codex-1'], ['opencode', null], ['antigravity', 'a-agy-1']] as const)
        if (random() < busy * 0.5)
          activity.push({ day: day(at), projectId, agentId, accountId, openbot: projectId === null && agentId === 'codex', agentsStarted: Math.round(1 + random() * 12 * busy), workMs: Math.round(random() * 4 * HOUR * busy) })
  }
  return {
    status: 'ready', progress: null, since: now - 59 * DAY, updatedAt: now - MINUTE, spend,
    sessions: sessions.sort((a, b) => b.end - a.end),
    activity,
    pullRequests: [
      { url: 'https://github.com/acme/acme-shop/pull/42', at: now - 2 * HOUR, projectId: 'p-shop', provider: 'claude', accountId: 'a-claude-1', openbot: false },
      { url: 'https://github.com/acme/acme-shop/pull/41', at: now - DAY, projectId: 'p-shop', provider: 'codex', accountId: 'a-codex-1', openbot: false },
      { url: 'https://github.com/acme/payments-api/pull/17', at: now - 3 * DAY, projectId: 'p-api', provider: 'claude', accountId: null, openbot: false }
    ],
    unpriced: ['gpt-6.3-nova'],
    measured: ['claude', 'codex', 'opencode']
  }
}

/** Two cards follow agents that are open in `createFakeApi`, by the ids it gives them. */
/** Files that each worktree changed. */
export const fakeTouched = () => new Map([
  ['w-shop-main', new Set(['src/checkout/total.ts', 'src/checkout/total.test.ts'])],
  ['w-shop-checkout', new Set(['src/checkout/Summary.tsx', 'src/checkout/total.ts'])],
  ['w-shop-tax', new Set(['src/checkout/Summary.tsx', 'src/tax/eu.ts'])]
])

export function fakeBoard(now: number): Card[] {
  const card = (id: string, column: Card['column'], title: string, rest: Partial<Card> = {}): Card => ({
    id, column, title, notes: '', projectId: 'p-shop', agentId: 'claude', harnessId: null, place: 'new-worktree', item: null,
    createdAt: now - 2 * DAY, movedAt: now - HOUR, startedAt: null, worktreeId: null, terminalId: null, branch: null, mergedPull: null, ...rest
  })
  return [
    card('c-tax', 'todo', 'Checkout total is off by one cent', {
      notes: 'It happens when a cart mixes tax rates. Keep the public API of total() as it is.',
      item: { id: 'linear:ENG-42', provider: 'linear', key: 'ENG-42', title: 'Checkout total is off by one cent', url: 'https://example.com' }
    }),
    card('c-retry', 'todo', 'Retry failed webhooks with a growing delay', { projectId: 'p-api', agentId: 'codex' }),
    card('c-empty', 'todo', 'Tell apart an empty cart from one that is still loading', { harnessId: 'h-1' }),
    card('c-summary', 'doing', 'Build the checkout summary', { agentId: 'codex', startedAt: now - 3 * HOUR, worktreeId: 'w-shop-checkout', terminalId: 't-4', branch: 'feature/checkout-flow' }),
    card('c-round', 'doing', 'Round totals after tax', { place: 'checkout', startedAt: now - 20 * MINUTE, worktreeId: 'w-shop-main', terminalId: 't-1' }),
    card('c-vat', 'review', 'EU tax rules for digital goods', { startedAt: now - DAY, worktreeId: 'w-shop-tax', terminalId: 't-gone', branch: 'fix/eu-tax-rules-for-digital-goods' }),
    card('c-tests', 'review', 'Review checkout tests', { agentId: 'codex', place: 'checkout', startedAt: now - 5 * HOUR, worktreeId: 'w-shop-main', terminalId: 't-3' }),
    card('c-badge', 'done', 'Fix cart badge count', { startedAt: now - 2 * DAY, branch: 'fix-cart-badge-count', mergedPull: 39 })
  ]
}
