import type { AgentActivity, Project, PullRequest } from '@shared/contract'

export type FlowFilter = 'all' | 'active' | 'need'
export type FlowNode = {
  id: string
  kind: 'project' | 'worktree' | 'agent' | 'quiet' | 'pull'
  name: string
  children: FlowNode[]
  activity?: AgentActivity
  pulls?: PullRequest[]
}
export type FlowEntry = { node: FlowNode; parent?: string; depth: number; visible: boolean; busy: boolean }
export const working = (a?: AgentActivity) => !!a && !a.failure && (a.state === 'working' || a.state === 'starting')
export const needsInput = (a?: AgentActivity) => !!a && !a.failure && a.state === 'needs-input'
export function activityState(a: AgentActivity) {
  return a.failure ? 'failed' : working(a) ? 'working' : needsInput(a) ? 'needs-input' : a.state
}
export function subtitle(a: AgentActivity) {
  return a.failure || (needsInput(a) ? 'Needs your input' : working(a) ? a.steps.find(s => s.status === 'working')?.title ?? 'Working' : a.state === 'done' ? 'Done' : 'Idle')
}

const ended = (pull: PullRequest) => pull.state === 'merged' || pull.state === 'closed'

export function pullSubtitle(pull: PullRequest): string {
  if (pull.state === 'merged') return 'Merged'
  if (pull.state === 'closed') return 'Closed'
  if (pull.state === 'draft') return 'Draft'
  if (pull.checks === 'failing') return 'Checks failed'
  if (pull.review === 'changes-requested') return 'Changes requested'
  if (pull.checks === 'running') return 'Checks running'
  if (pull.review === 'required') return 'Waiting for review'
  if (pull.review === 'approved') return 'Ready to merge'
  return 'Open'
}

export function buildFlow(projects: Project[], activities: AgentActivity[], pulls: PullRequest[]): FlowNode[] {
  return projects.map(project => {
    const children: FlowNode[] = []
    const quiet: FlowNode[] = []
    const projectPulls = pulls.filter(p => p.projectId === project.id)
    const remaining = new Map(projectPulls.map(pull => [pull.number, pull]))
    for (const tree of project.worktrees) {
      const agents = new Map<string, FlowNode & { activity: AgentActivity }>(activities.filter(a => a.worktreeId === tree.id).map(a => [a.id, {
        id: 'agent:' + a.id, kind: 'agent', name: a.title, activity: a, children: []
      } satisfies FlowNode] as const))
      const branch: FlowNode = { id: 'tree:' + tree.id, kind: 'worktree', name: tree.branch ?? tree.name, children: [] }
      for (const node of agents.values()) {
        const parent = agents.get(node.activity.parentId ?? '')
        // A missing parent leaves the agent attached to its worktree.
        let ancestor = parent
        const seen = new Set([node.activity.id])
        while (ancestor && !seen.has(ancestor.activity.id)) {
          seen.add(ancestor.activity.id)
          ancestor = agents.get(ancestor.activity.parentId ?? '')
        }
        const siblings = parent && !ancestor ? parent.children : branch.children
        siblings.push(node)
      }
      const matching = [...remaining.values()].filter(pull => pull.branch === tree.branch)
        .sort((a, b) => Number(ended(a)) - Number(ended(b)) || b.updatedAt - a.updatedAt)
      if (matching.length) {
        branch.pulls = matching
        matching.forEach(pull => remaining.delete(pull.number))
      }
      const branches = branch.children.length || matching.some(pull => !ended(pull)) ? children : quiet
      branches.push(branch)
    }
    for (const pull of remaining.values()) {
      const group = ended(pull) ? quiet : children
      group.push({ id: 'pull:' + project.id + ':' + pull.number, kind: 'pull', name: 'PR ' + pull.number, pulls: [pull], children: [] })
    }
    if (quiet.length) children.push({ id: 'quiet:' + project.id, kind: 'quiet', name: quiet.length + ' quiet', children: [] })
    return { id: 'repo:' + project.id, kind: 'project', name: project.name, children }
  })
}

export function flattenFlow(roots: FlowNode[], filter: FlowFilter, folded: ReadonlySet<string>): FlowEntry[] {
  const matches = (n: FlowNode): boolean => filter === 'all' || needsInput(n.activity) || (filter === 'active' && working(n.activity)) || n.children.some(matches)
  const busy = (n: FlowNode): boolean => working(n.activity) || n.children.some(busy)
  const entries: FlowEntry[] = []
  function visit(node: FlowNode, depth: number, shown: boolean, parent?: string) {
    const visible = shown && matches(node)
    entries.push({ node, parent, depth, visible, busy: busy(node) })
    const closed = folded.has(node.id)
    node.children.forEach(child => visit(child, depth + 1, visible && !closed, node.id))
  }
  roots.forEach(n => visit(n, 0, true))
  return entries
}
export function orderAgents(entries: FlowEntry[]) {
  const agents = entries.flatMap(e => e.node.activity ? [e.node.activity] : [])
  const rank = (a: AgentActivity) => needsInput(a) ? 0 : working(a) ? 1 : 2
  return agents.length > 6 ? agents.sort((a, b) => rank(a) - rank(b)) : agents
}

export type FlowWidth = { id: string; depth: number; preferred: number; group: 'open' | 'open-pull' | 'structure' | 'closed' }

/** Reduce the gap first, then card widths in priority order. Only visible
 * cards participate, and a column reserves the width of its widest card. */
export function fitFlowWidths(cards: FlowWidth[], width: number) {
  const widths = new Map(cards.map(card => [card.id, card.preferred]))
  const count = Math.max(0, ...cards.map(card => card.depth)) + 1
  const required = () => {
    const columns = Array<number>(count).fill(0)
    for (const card of cards) columns[card.depth] = Math.max(columns[card.depth]!, widths.get(card.id)!)
    return columns.reduce((sum, value) => sum + value, 0) + (count - 1) * 24
  }
  if (width < 620) return { widths, wide: false }
  for (const [group, minimum] of [['open', 300], ['open-pull', 240], ['structure', 120], ['closed', 200]] as const) {
    if (required() <= width) break
    const candidates = cards.filter(card => card.group === group)
    const widest = new Map<number, number>()
    const otherWidest = new Map<number, number>()
    for (const card of cards) {
      const groupWidths = card.group === group ? widest : otherWidest
      groupWidths.set(card.depth, Math.max(groupWidths.get(card.depth) ?? 0, widths.get(card.id)!))
    }
    const apply = (fraction: number) => {
      for (const card of candidates) {
        const natural = widest.get(card.depth)!
        const floor = Math.max(minimum, otherWidest.get(card.depth) ?? 0)
        const cap = Math.ceil(natural - Math.max(0, natural - floor) * fraction)
        widths.set(card.id, Math.min(card.preferred, cap))
      }
    }
    apply(1)
    if (required() > width) continue
    // Find the smallest reduction that fits, preserving natural card widths.
    let low = 0, high = 1
    for (let i = 0; i < 16; i++) {
      const middle = (low + high) / 2
      apply(middle)
      if (required() <= width) high = middle
      else low = middle
    }
    apply(high)
  }
  const wide = required() <= width
  return { widths: wide ? widths : new Map(cards.map(card => [card.id, card.preferred])), wide }
}

export type Box = { x: number; y: number; w: number; h: number; head: number }
export function layoutFlow(entries: FlowEntry[], sizes: Map<string, Pick<Box, 'w' | 'h' | 'head'>>, width: number, forceWide?: boolean) {
  const visible = entries.filter(e => e.visible)
  const columns = Array.from({ length: Math.max(0, ...visible.map(e => e.depth)) + 1 }, (_, d) =>
    Math.max(0, ...visible.filter(e => e.depth === d).map(e => sizes.get(e.node.id)!.w)))
  const gap = Math.min(120, (width - columns.reduce((a, b) => a + b, 0)) / Math.max(1, columns.length - 1))
  const wide = forceWide ?? (gap >= 24 && width >= 620)
  const boxes = new Map<string, Box>()
  let y = 0
  const put = (e: FlowEntry) => {
    const size = sizes.get(e.node.id)!
    const children = visible.filter(c => c.parent === e.node.id)
    const x = wide ? columns.slice(0, e.depth).reduce((a, b) => a + b + gap, 0) : Math.min(e.depth * 20, Math.max(0, width - 180))
    const box = { ...size, x, y, w: Math.min(size.w, width - x) }
    boxes.set(e.node.id, box)
    if (!wide) y += box.h + 10
    for (const child of children) put(child)
    if (wide) y = Math.max(y, box.y + box.h + 12)
  }
  for (const e of visible.filter(e => !e.parent)) { put(e); y += 26 }
  return { boxes, height: y, wide }
}

export type Spring = { value: number; velocity: number }
export function spring(s: Spring, target: number, dt: number, immediate = false, stiffness = 200) {
  if (!immediate) {
    s.velocity += ((target - s.value) * stiffness - s.velocity * 25) * dt
    s.value += s.velocity * dt
  }
  if (immediate || (Math.abs(target - s.value) < .05 && Math.abs(s.velocity) < .1)) {
    s.value = target
    s.velocity = 0
  }
  return s.value !== target || s.velocity !== 0
}

export function repoSeal(name: string): boolean[] {
  let hash = 2166136261
  for (const c of name) hash = Math.imul(hash ^ c.codePointAt(0)!, 16777619)
  if (!(hash & 255)) hash |= 1
  return Array.from({ length: 16 }, (_, i) => Boolean((hash >>> (Math.floor(i / 4) * 2 + Math.min(i % 4, 3 - i % 4))) & 1))
}
