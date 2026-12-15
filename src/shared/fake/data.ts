import { INBOX_PROVIDERS } from '../contract'
import type {
  Account, AccountUsage, AgentInfo, GitBranch, GitCommit, GitStatus, InboxItem, InboxState, Project, Worktree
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
    ['package.json', '{\n  "name": "acme-shop",\n  "type": "module"\n}\n'],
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
