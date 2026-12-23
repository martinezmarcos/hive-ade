import type { OpenBotAgent, OpenBotChannel, OpenBotTask, OpenBotState } from '@shared/contract'

export type GroupView = 'Chat' | 'Tasks' | 'Team'
export const groupsFor = (state: OpenBotState | null) =>
  state?.status === 'running' || state?.status === 'closed' ? state.channels : []

export function orderGroups(groups: OpenBotChannel[], closed = false) {
  const active = (g: OpenBotChannel) => Number(!!(g.unread || (!closed && g.working.length)))
  return [...groups].sort((a, b) => active(b) - active(a) || b.at - a.at)
}

export function memberIds(group: OpenBotChannel) {
  return [...new Set([...(group.leadId ? [group.leadId] : []), ...group.members])]
}

export function teamIds(group: OpenBotChannel) {
  const rank = (id: string) => id === group.leadId ? 0 : group.working.includes(id) ? 1 : 2
  return memberIds(group).sort((a, b) => rank(a) - rank(b))
}

export type TaskNode = { task: OpenBotTask; children: TaskNode[] }
export function taskTree(tasks: OpenBotTask[]): TaskNode[] {
  const nodes = new Map(tasks.map(task => [task.id, { task, children: [] } as TaskNode]))
  const requests: TaskNode[] = []
  for (const node of nodes.values()) {
    const parent = node.task.parentId && nodes.get(node.task.parentId)
    if (parent) parent.children.push(node)
    else requests.push(node)
  }
  return requests.reverse()
}

export function descendants(node: TaskNode): OpenBotTask[] {
  return node.children.flatMap(child => [child.task, ...descendants(child)])
}

export function lastRequest(group: OpenBotChannel) {
  return taskTree(group.tasks)[0]
}

export function groupSummary(group: OpenBotChannel, closed = false) {
  const last = lastRequest(group)
  const tasks = last ? descendants(last) : []
  const work = (closed ? 0 : group.working.length) + ' of ' + memberIds(group).length + ' working'
  return work + (last ? ' · ' + tasks.filter(t => t.state === 'done').length + ' of ' + tasks.length + ' tasks done' : ' · Nothing asked yet')
}

export function defaultGroupView(group: OpenBotChannel, closed = false): GroupView {
  const last = lastRequest(group)
  return (!closed && group.working.length) || (last && [last.task, ...descendants(last)].some(t => t.state === 'failed')) ? 'Tasks' : 'Chat'
}

export function groupLabel(group: OpenBotChannel, agents: OpenBotAgent[], closed = false) {
  const lead = agents.find(a => a.id === group.leadId)
  return [group.name, group.leadId && 'led by ' + (lead?.name ?? 'Removed agent'), memberIds(group).length + ' agents',
    (closed ? 0 : group.working.length) + ' working', group.unread + ' unread'].filter(Boolean).join(', ')
}

export function memberTask(group: OpenBotChannel, id: string) {
  return group.tasks.findLast(t => t.agentId === id && t.state === 'working') ?? group.tasks.findLast(t => t.agentId === id)
}
