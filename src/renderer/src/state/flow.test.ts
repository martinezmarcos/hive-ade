import { describe, expect, it } from 'vitest'
import type { AgentActivity, Project, PullRequest } from '@shared/contract'
import { buildFlow, fitFlowWidths, flattenFlow, layoutFlow, orderAgents, pullSubtitle, repoSeal, spring, subtitle, type FlowWidth } from './flow'

const project: Project = {
  id: 'p', name: 'Repo', path: '/repo', collapsed: false, color: null, isGitRepo: true,
  worktrees: [{ id: 'w', projectId: 'p', name: 'main', branch: 'main', path: '/repo', isPrimary: true, changes: null }]
}
const agent = (id: string, patch: Partial<AgentActivity> = {}): AgentActivity => ({
  id, title: id, terminalId: id, worktreeId: 'w', parentId: null, agent: 'codex', state: 'working',
  since: 0, steps: [], next: [], question: null, failure: null, ...patch
})
const entries = (agents: AgentActivity[], filter: 'all' | 'active' | 'need' = 'all', folded = new Set<string>()) =>
  flattenFlow(buildFlow([project], agents, []), filter, folded)

describe('Flow', () => {
  it('attaches nested and orphaned subagents, ignoring removed worktrees', () => {
    const rows = entries([agent('a'), agent('b', { parentId: 'a' }), agent('c', { parentId: 'b' }),
      agent('orphan', { parentId: 'missing' }), agent('removed', { worktreeId: 'removed' })])
    expect(rows.find(e => e.node.id === 'agent:c')?.parent).toBe('agent:b')
    expect(rows.find(e => e.node.id === 'agent:orphan')?.parent).toBe('tree:w')
    expect(rows.some(e => e.node.id === 'agent:removed')).toBe(false)
  })
  it('keeps ancestors of matching agents and respects folds', () => {
    const agents = [agent('a', { state: 'done' }), agent('b', { parentId: 'a', state: 'needs-input' }), agent('c')]
    expect(entries(agents, 'need').filter(e => e.visible).map(e => e.node.id)).toEqual(['repo:p', 'tree:w', 'agent:a', 'agent:b'])
    expect(entries(agents, 'active').filter(e => e.visible).length).toBe(5)
    expect(entries(agents, 'all', new Set(['tree:w'])).filter(e => e.visible).length).toBe(2)
  })
  it('prioritizes questions then active agents when there are more than six', () => {
    const agents = [...Array.from({ length: 6 }, (_, i) => agent(String(i), { state: 'done' })), agent('active'), agent('question', { state: 'needs-input' })]
    expect(orderAgents(entries(agents)).map(a => a.id)).toEqual(['question', 'active', '0', '1', '2', '3', '4', '5'])
  })
  it('lays out uneven cards without overlap, aligning the first child in wide mode', () => {
    const rows = entries([agent('a'), agent('b', { parentId: 'a' }), agent('c'), agent('d', { parentId: 'c' })])
    const sizes = new Map(rows.map((e, i) => [e.node.id, { w: 160, h: i % 2 ? 200 : 56, head: 44 }]))
    for (const width of [1280, 390]) {
      const { boxes, wide } = layoutFlow(rows, sizes, width)
      const all = [...boxes.values()]
      for (const a of all) {
        expect(a.x + a.w).toBeLessThanOrEqual(width)
        for (const b of all.filter(b => b !== a)) {
          expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
        }
      }
      if (wide) for (const row of rows) {
        const child = rows.find(e => e.parent === row.node.id)
        if (child) expect(boxes.get(row.node.id)?.y).toBe(boxes.get(child.node.id)?.y)
      }
    }
  })
  it('handles empty, failed, question and long titles', () => {
    expect(entries([], 'active').some(e => e.visible)).toBe(false)
    expect(subtitle(agent('fail', { failure: 'Exit 1' }))).toBe('Exit 1')
    expect(subtitle(agent('question', { state: 'needs-input' }))).toBe('Needs your input')
    const title = 'Long '.repeat(100)
    expect(entries([agent('a', { title })]).at(-1)?.node.name).toBe(title)
  })
  it('generates a deterministic symmetric 4x4 seal', () => {
    const seal = repoSeal('Hive')
    expect(seal).toEqual(repoSeal('Hive'))
    expect(seal).not.toEqual(repoSeal('Other'))
    expect(seal).toHaveLength(16)
    for (let row = 0; row < 4; row++) expect(seal.slice(row * 4, row * 4 + 4)).toEqual(seal.slice(row * 4, row * 4 + 4).reverse())
  })
  it('retains velocity on retarget and settles', () => {
    const s = { value: 0, velocity: 0 }
    spring(s, 100, .016)
    const velocity = s.velocity
    spring(s, -100, 0)
    expect(s.velocity).toBe(velocity)
    for (let i = 0; i < 300; i++) spring(s, -100, .016)
    expect(s).toEqual({ value: -100, velocity: 0 })
  })
})

const pull = (number: number, patch: Partial<PullRequest> = {}): PullRequest => ({
  projectId: project.id, number, title: 'Change ' + number, url: 'https://github.com/acme/repo/pull/' + number,
  branch: 'main', state: 'open', review: null, checks: null, updatedAt: number, ...patch
})

describe('Flow pull requests', () => {
  it('joins a PR to its branch, keeps the branch name and agents, and shows unmatched open PRs independently', () => {
    const joined = pull(42, { review: 'approved' })
    const standalone = pull(41, { branch: 'another' })
    const [repo] = buildFlow([project], [agent('a')], [joined, standalone, pull(99, { projectId: 'elsewhere' })])
    expect(repo?.children.map(n => [n.id, n.name])).toEqual([['tree:w', 'main'], ['pull:p:41', 'PR 41']])
    expect(repo?.children[0]?.pulls).toEqual([joined])
    expect(repo?.children[0]?.children.map(n => n.id)).toEqual(['agent:a'])
    expect(repo?.children[1]?.pulls).toEqual([standalone])
  })

  it('keeps open branches visible before agents start and groups ended PRs without agents as quiet', () => {
    const joined = pull(42, { state: 'merged' })
    const closed = pull(41, { branch: 'another', state: 'closed' })
    const draft = pull(40, { branch: 'third', state: 'draft' })
    expect(buildFlow([project], [], [joined, closed, draft])[0]?.children.map(n => n.name)).toEqual(['PR 40', '2 quiet'])
    expect(buildFlow([project], [agent('a')], [joined, closed])[0]?.children.map(n => n.name)).toEqual(['main', '1 quiet'])
    expect(buildFlow([project], [], [pull(42)])[0]?.children.map(n => n.name)).toEqual(['main'])
  })

  it('prefers the current PR when several share one worktree branch', () => {
    const active = pull(42)
    const merged = pull(43, { state: 'merged' })
    const [repo] = buildFlow([project], [], [merged, active])
    expect(repo?.children).toHaveLength(1)
    expect(repo?.children[0]?.pulls).toEqual([active, merged])
  })

  it.each([
    [{ state: 'merged', checks: 'failing', review: 'changes-requested' }, 'Merged'],
    [{ state: 'closed', checks: 'failing', review: 'changes-requested' }, 'Closed'],
    [{ state: 'draft', checks: 'failing', review: 'changes-requested' }, 'Draft'],
    [{ checks: 'failing', review: 'changes-requested' }, 'Checks failed'],
    [{ checks: 'running', review: 'changes-requested' }, 'Changes requested'],
    [{ checks: 'running', review: 'required' }, 'Checks running'],
    [{ checks: 'running', review: 'approved' }, 'Checks running'],
    [{ checks: 'passing', review: 'required' }, 'Waiting for review'],
    [{ checks: 'passing', review: 'approved' }, 'Ready to merge'],
    [{}, 'Open']
  ] satisfies [Partial<PullRequest>, string][])('uses precedence for %j', (patch, expected) => {
    expect(pullSubtitle(pull(42, patch))).toBe(expected)
  })
})

describe('Flow column shrinking', () => {
  const cards: FlowWidth[] = [
    { id: 'project', depth: 0, preferred: 220, group: 'structure' },
    { id: 'branch', depth: 1, preferred: 220, group: 'structure' },
    { id: 'agent', depth: 2, preferred: 380, group: 'open' },
    { id: 'child', depth: 3, preferred: 284, group: 'closed' }
  ]
  it('uses the available gaps before shrinking any cards', () => {
    const { wide, widths } = fitFlowWidths(cards, 1200)
    expect(wide).toBe(true)
    expect([...widths.values()]).toEqual([220, 220, 380, 284])
  })
  it('shrinks open cards before structure, then closed agents', () => {
    const open = fitFlowWidths(cards, 1100)
    expect(open.wide).toBe(true)
    expect([...open.widths.values()]).toEqual([220, 220, 304, 284])
    const structure = fitFlowWidths(cards, 1000)
    expect(structure.wide).toBe(true)
    expect([...structure.widths.values()]).toEqual([172, 172, 300, 284])
    const closed = fitFlowWidths(cards, 880)
    expect(closed.wide).toBe(true)
    expect([...closed.widths.values()]).toEqual([120, 120, 300, 268])
  })
  it('only falls back when the minimum column widths and gaps cannot fit', () => {
    expect(fitFlowWidths(cards, 812).wide).toBe(true)
    expect(fitFlowWidths(cards, 811).wide).toBe(false)
    expect(fitFlowWidths(cards, 390).wide).toBe(false)
  })
  it('keeps desktop columns with two expanded agents in the same column or an expanded subagent', () => {
    const second = { id: 'second', depth: 2, preferred: 380, group: 'open' } as const
    const child = { id: 'child', depth: 3, preferred: 204, group: 'closed' } as const
    expect(fitFlowWidths([...cards.slice(0, 3), second, child], 960).wide).toBe(true)
    expect(fitFlowWidths([...cards.slice(0, 2), { ...cards[2]!, preferred: 284, group: 'closed' }, { ...child, preferred: 380, group: 'open' }], 960).wide).toBe(true)
  })
  it('caps only the wide cards in each column, leaving shorter titles intact', () => {
    const { wide, widths } = fitFlowWidths([
      ...cards,
      { id: 'main', depth: 1, preferred: 82, group: 'structure' },
      { id: 'medium-branch', depth: 1, preferred: 150, group: 'structure' },
      { id: 'long-branch', depth: 1, preferred: 210, group: 'structure' }
    ], 1000)
    expect(wide).toBe(true)
    expect(widths.get('branch')).toBe(172)
    expect(widths.get('long-branch')).toBe(172)
    expect(widths.get('medium-branch')).toBe(150)
    expect(widths.get('main')).toBe(82)
  })

  it('shrinks open PRs after open agents and before structural cards', () => {
    const withPull: FlowWidth[] = [
      cards[0]!,
      { id: 'pr', depth: 1, preferred: 300, group: 'open-pull' },
      cards[2]!,
      { id: 'child', depth: 3, preferred: 204, group: 'closed' }
    ]
    const agent = fitFlowWidths(withPull, 1120)
    expect(agent.wide).toBe(true)
    expect([...agent.widths.values()]).toEqual([220, 300, 324, 204])
    const pr = fitFlowWidths(withPull, 1050)
    expect(pr.wide).toBe(true)
    expect([...pr.widths.values()]).toEqual([220, 254, 300, 204])
    const desktop = fitFlowWidths([...withPull, { id: 'another-branch', depth: 1, preferred: 220, group: 'structure' }], 960)
    expect(desktop.wide).toBe(true)
    expect([...desktop.widths.values()]).toEqual([144, 240, 300, 204, 220])
  })

  it('does not enlarge naturally short cards to their shrinking floor', () => {
    const short = { ...cards[0]!, preferred: 90 }
    expect(fitFlowWidths([short, ...cards.slice(1)], 850).widths.get('project')).toBe(90)
  })
})
