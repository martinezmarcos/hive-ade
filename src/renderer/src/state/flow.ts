import type { AgentActivity, Project, PullRequest, Worktree } from '@shared/contract'

export const working = (a?: AgentActivity) => !!a && !a.failure && (a.state === 'working' || a.state === 'starting')
export const needsInput = (a?: AgentActivity) => !!a && !a.failure && a.state === 'needs-input'
export function activityState(a: AgentActivity) {
  return a.failure ? 'failed' : working(a) ? 'working' : needsInput(a) ? 'needs-input' : a.state
}
export function subtitle(a: AgentActivity) {
  return a.failure || (needsInput(a) ? 'Needs your input' : working(a) ? a.steps.find(s => s.status === 'working')?.title ?? 'Working' : a.state === 'done' ? 'Done' : 'Idle')
}

export const ended = (pull: PullRequest) => pull.state === 'merged' || pull.state === 'closed'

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


export type FlowRow = {
  id: string
  project: Project
  name: string
  tree?: Worktree
  agents: AgentActivity[]
  pulls: PullRequest[]
}
export type FlowGroup = { project: Project; active: FlowRow[]; quiet: FlowRow[] }
export type FlowChoice = { rowId: string; agentId: string | null }

export function sortPulls(pulls: PullRequest[]) {
  const rank = (pull: PullRequest) => pull.state === 'open' ? 0 : pull.state === 'draft' ? 1 : 2
  return [...pulls].sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt)
}

export function visiblePulls(pulls: PullRequest[]) {
  const sorted = sortPulls(pulls)
  return [...sorted.filter(pull => !ended(pull)), ...sorted.filter(ended).slice(0, 3)]
}

export function buildFlow(projects: Project[], activities: AgentActivity[], pulls: PullRequest[]): FlowGroup[] {
  return projects.map(project => {
    const active: FlowRow[] = [], quiet: FlowRow[] = []
    const remaining = new Map(sortPulls(pulls.filter(p => p.projectId === project.id)).map(p => [p.number, p]))
    for (const tree of project.worktrees) {
      const matching = [...remaining.values()].filter(p => p.branch === tree.branch)
      matching.forEach(p => remaining.delete(p.number))
      const agents = activities.filter(a => a.worktreeId === tree.id)
      const row = { id: 'tree:' + tree.id, project, name: tree.branch ?? tree.name, tree, agents, pulls: matching }
      const group = agents.length || matching.some(p => !ended(p)) ? active : quiet
      group.push(row)
    }
    for (const pull of remaining.values()) {
      if (ended(pull)) continue
      const row = { id: 'pull:' + project.id + ':' + pull.number, project, name: pull.branch, agents: [], pulls: [pull] }
      active.push(row)
    }
    return { project, active, quiet }
  })
}

export function flowRows(groups: FlowGroup[]) {
  return groups.flatMap(group => [...group.active, ...group.quiet])
}

/** Only an explicit user selection can open a quiet group automatically. */
export function quietProjectForChoice(groups: FlowGroup[], selectedId: string | undefined, userRowId: string | null) {
  if (!userRowId || userRowId !== selectedId) return undefined
  return groups.find(group => group.quiet.some(row => row.id === userRowId))?.project.id
}

export function stateLabel(a: AgentActivity) {
  switch (activityState(a)) {
    case 'working': return 'Working'
    case 'needs-input': return 'Needs your answer'
    case 'failed': return 'Failed'
    case 'done': return 'Done'
    case 'exited': return 'Exited'
    default: return 'Idle'
  }
}

export function stepDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export function activityTimeLabel(a: AgentActivity, now: number) {
  const ms = Math.max(0, now - a.since)
  const minutes = Math.floor(ms / 60_000)
  const hours = Math.floor(minutes / 60)
  const label = stateLabel(a)
  if (working(a)) {
    const remainder = minutes % 60
    const elapsed = hours ? hours + ' h' + (remainder ? ' ' + remainder + ' min' : '') : stepDuration(ms)
    return label + ' for ' + elapsed
  }
  const elapsed = minutes < 1 ? 'just now' : hours < 1 ? minutes + ' min' : hours < 24 ? hours + ' h' : Math.floor(hours / 24) + ' d'
  if (needsInput(a)) return label + ' · ' + elapsed
  if (minutes < 1) return label + ' ' + elapsed
  return a.state === 'idle' && !a.failure ? label + ' for ' + elapsed : label + ' ' + elapsed + ' ago'
}

function rank(a: AgentActivity) {
  return needsInput(a) ? a.question ? 0 : 1 : working(a) ? 2 : 3
}

function latestActivity(a: AgentActivity) {
  return Math.max(a.since, ...a.steps.map(step => step.endedAt ?? step.startedAt))
}

export function importantAgent(agents: AgentActivity[]) {
  return [...agents].sort((a, b) => rank(a) - rank(b) || (needsInput(a) ? a.since - b.since : latestActivity(b) - latestActivity(a)))[0]
}

export function chooseFlow(rows: FlowRow[], previous: FlowChoice | null): FlowChoice | null {
  const kept = rows.find(row => row.id === previous?.rowId)
  if (kept) return { rowId: kept.id, agentId: kept.agents.find(a => a.id === previous?.agentId)?.id ?? importantAgent(kept.agents)?.id ?? null }
  const best = importantAgent(rows.flatMap(row => row.agents))
  const row = (best && rows.find(row => row.agents.some(a => a.id === best.id))) ?? rows[0]
  return row ? { rowId: row.id, agentId: best?.id ?? null } : null
}

export function questionsFor(rows: FlowRow[], selectedId?: string) {
  return rows.filter(row => row.id !== selectedId).flatMap(row => row.agents.filter(needsInput).map(agent => ({ row, agent })))
    .sort((a, b) => a.agent.since - b.agent.since)
}

export function subagents(row: FlowRow, agent?: AgentActivity) {
  return agent ? row.agents.filter(a => a.parentId === agent.id && a.id !== agent.id) : []
}

export function rootAgents(row: FlowRow) {
  const ids = new Set(row.agents.map(a => a.id))
  const roots = row.agents.filter(a => !a.parentId || !ids.has(a.parentId))
  return roots.length ? roots : row.agents
}

export function flowTiles(row: FlowRow | undefined, agent: AgentActivity | undefined, rows: FlowRow[], pulls: PullRequest[]) {
  return {
    worktrees: rows.length > 0,
    main: !!row,
    next: !!agent?.next.length,
    subagents: !!row && subagents(row, agent).length > 0,
    changes: !!row?.tree?.changes && (row.tree.changes.files > 0 || row.tree.changes.additions > 0 || row.tree.changes.deletions > 0),
    needs: questionsFor(rows, row?.id).length > 0,
    pulls: pulls.length > 0
  }
}
