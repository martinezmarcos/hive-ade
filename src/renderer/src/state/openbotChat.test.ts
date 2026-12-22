import { expect, it } from 'vitest'
import type { OpenBotAgent, OpenBotMessage, OpenBotRoutine, OpenBotRun } from '@shared/contract'
import { canRunRoutine, dayLabel, groupChat, guideMode, pendingInChat, runLabel, modelGroups, newChatReason, roomRowId, roomAge } from './openbotChat'

const message = (id: string, patch: Partial<OpenBotMessage> = {}): OpenBotMessage => ({
  id, agentId: null, from: 'agent', text: 'Hello', at: new Date(2026, 0, 1, 12).getTime(),
  by: null, progress: false, status: 'sent', files: [], error: null, deliveryId: null, run: null, ...patch
})

it('groups consecutive progress on the same day and preserves message order', () => {
  const messages = [message('1'), message('2', { progress: true }), message('3', { progress: true }),
    message('4', { progress: true, at: new Date(2026, 0, 2, 12).getTime() }), message('5')]
  expect(groupChat(messages).map(group => group.messages.map(m => m.id))).toEqual([['1'], ['2', '3'], ['4'], ['5']])
})

it('reconciles only new user messages with the submitted text', () => {
  const at = Date.now()
  const pending = { id: 1, text: 'Hello', at, known: ['old'], sending: false, deliveryId: null }
  const old = message('old', { from: 'user', at })
  expect(pendingInChat(pending, [old, message('other', { at }), message('routine', { from: 'user', at, by: 'Routine' })])).toBe(false)
  expect(pendingInChat(pending, [old, message('new', { from: 'user', at, status: 'queued' })])).toBe(true)
})

it('selects the guide from current connection state', () => {
  expect(guideMode('closed', false)).toBe('open')
  expect(guideMode('running', false)).toBe('permissions')
  expect(guideMode('running', true)).toBe('ready')
  expect(guideMode('absent', false)).toBe('unavailable')
})

it('names the last two days by the calendar, not by hours', () => {
  const at = (day: number, hour: number) => new Date(2026, 5, day, hour).getTime()
  expect(dayLabel(at(10, 0), at(10, 23))).toBe('Today')
  expect(dayLabel(at(9, 23), at(10, 1))).toBe('Yesterday')
  expect(dayLabel(at(8, 23), at(10, 1))).toContain('8')
})

it('matches the returned delivery only, even among equal messages', () => {
  const at = Date.now()
  const pending = { id: 1, text: 'Hello', at, known: [], sending: false, deliveryId: 'second' }
  const first = message('1', { from: 'user', at, deliveryId: 'first' })
  const second = message('2', { from: 'user', at, deliveryId: 'second' })
  expect(pendingInChat(pending, [first])).toBe(false)
  expect(pendingInChat(pending, [first, second])).toBe(true)
  expect(pendingInChat({ ...pending, sending: true }, [second])).toBe(false)
})

it('labels routine states and measures elapsed time', () => {
  const run: OpenBotRun = { status: 'running', startedAt: 1000, endedAt: null, error: null }
  expect(runLabel(run, 244000)).toBe('Running for 4:03')
  expect(runLabel({ ...run, status: 'succeeded', endedAt: 1321000 }, 9999999)).toBe('Succeeded in 22 min')
  expect(runLabel({ ...run, status: 'needs-attention' }, 244000)).toBe('Needs attention')
})

it('allows a reachable paused routine to run unless a run is active', () => {
  const routine: OpenBotRoutine = { id: 'r', name: 'Routine', agentId: 'a', agentName: 'Ada', active: false, schedule: '', timezone: '', nextRunAt: null, lastRun: null }
  expect(canRunRoutine(routine, true)).toBe(true)
  expect(canRunRoutine(routine, false)).toBe(false)
  for (const status of ['queued', 'running', 'needs-attention'] as const) {
    expect(canRunRoutine({ ...routine, lastRun: { status, startedAt: 0, endedAt: null, error: null } }, true)).toBe(false)
  }
})

it('keeps resets separate and folds progress only within one agent', () => {
  const groups = groupChat([
    message('a', { agentId: 'a', progress: true }),
    message('b', { agentId: 'b', progress: true }),
    message('c', { agentId: 'b', progress: true }),
    message('reset', { from: 'new-chat', progress: true }),
    message('d', { agentId: 'b', progress: true })
  ])
  expect(groups.map(group => group.messages.map(m => m.id))).toEqual([['a'], ['b', 'c'], ['reset'], ['d']])
  expect(groups[2]).toMatchObject({ separator: true, progress: false })
})

it('groups known models with the current provider first, including the current model', () => {
  const agent = { provider: 'claude', model: 'custom' } as OpenBotAgent
  expect([...modelGroups([{ provider: 'codex', model: 'gpt' }, { provider: 'claude', model: 'sonnet' }, { provider: 'claude', model: 'custom' }], agent)])
    .toEqual([['claude', ['custom', 'sonnet']], ['codex', ['gpt']]])
})

it('blocks new chats during active turns, requests or queued sends', () => {
  const agent = { state: 'idle' } as OpenBotAgent
  expect(newChatReason(agent, [])).toBe('')
  expect(newChatReason({ ...agent, state: 'working' }, [])).toBeTruthy()
  expect(newChatReason({ ...agent, state: 'needs-input' }, [])).toBeTruthy()
  expect(newChatReason(agent, [], true)).toBeTruthy()
  expect(newChatReason(agent, [{ id: 1, text: 'Hello', at: 0, known: [], sending: true }])).toBeTruthy()
})

it('distinguishes rooms with the same ID and labels an empty channel', () => {
  expect(roomRowId('channel', 'same')).not.toBe(roomRowId('thread', 'same'))
  expect(roomAge(0, 120000)).toBe('No messages yet')
  expect(roomAge(60000, 120000)).toBe('1 min ago')
})
