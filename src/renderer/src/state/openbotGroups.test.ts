import { expect, it } from 'vitest'
import type { OpenBotChannel, OpenBotTask } from '@shared/contract'
import { defaultGroupView, groupLabel, groupSummary, lastRequest, memberTask, orderGroups, taskTree, teamIds } from './openbotGroups'

const task = (id: string, parentId: string | null, state: OpenBotTask['state']): OpenBotTask => ({
  id, parentId, state, agentId: 'worker', title: id, text: id, expected: '', error: null, after: [], startedAt: null, endedAt: null, tries: 1
})
const group = (patch: Partial<OpenBotChannel> = {}): OpenBotChannel => ({
  id: 'launch', name: 'Launch', about: '', members: ['worker', 'lead', 'other'], leadId: 'lead',
  working: ['worker'], tasks: [], unread: 3, at: 100, chatVersion: 1, ...patch
})

it('orders unread or working groups by recency before quiet ones', () => {
  const quiet = group({ id: 'quiet', working: [], unread: 0, at: 300 })
  const active = group({ id: 'active', unread: 0, at: 200 })
  expect(orderGroups([quiet, group(), active]).map(g => g.id)).toEqual(['active', 'launch', 'quiet'])
  expect(orderGroups([quiet, group(), active], true).map(g => g.id)).toEqual(['launch', 'quiet', 'active'])
})

it('builds requests newest first and counts all descendants of the last request', () => {
  const tasks = [task('old', null, 'failed'), task('root', null, 'waiting'), task('child', 'root', 'done'), task('grandchild', 'child', 'working')]
  const g = group({ tasks })
  expect(taskTree(tasks).map(n => n.task.id)).toEqual(['root', 'old'])
  expect(lastRequest(g)?.children[0]?.children[0]?.task.id).toBe('grandchild')
  expect(groupSummary(g)).toBe('1 of 3 working · 1 of 2 tasks done')
  expect(defaultGroupView(g)).toBe('Tasks')
  expect(defaultGroupView({ ...g, working: [] })).toBe('Chat')
  expect(defaultGroupView({ ...g, working: [], tasks: [...tasks, task('new', null, 'failed')] })).toBe('Tasks')
})

it('puts the lead first, selects a working task, and handles empty groups', () => {
  const g = group({ members: ['other', 'worker', 'lead'], tasks: [task('active', null, 'working'), task('last', null, 'done')] })
  expect(teamIds(g)).toEqual(['lead', 'worker', 'other'])
  expect(memberTask(g, 'worker')?.id).toBe('active')
  expect(groupLabel(g, [], true)).toBe('Launch, led by Removed agent, 3 agents, 0 working, 3 unread')
  expect(defaultGroupView(group({ working: [] }))).toBe('Chat')
  expect(groupSummary(group({ working: [] }))).toContain('Nothing asked yet')
})
