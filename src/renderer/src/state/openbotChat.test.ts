import { expect, it } from 'vitest'
import type { OpenBotMessage } from '@shared/contract'
import { dayLabel, groupChat, guideMode, pendingInChat } from './openbotChat'

const message = (id: string, patch: Partial<OpenBotMessage> = {}): OpenBotMessage => ({
  id, from: 'agent', text: 'Hello', at: new Date(2026, 0, 1, 12).getTime(),
  by: null, progress: false, status: 'sent', files: [], ...patch
})

it('groups consecutive progress on the same day and preserves message order', () => {
  const messages = [message('1'), message('2', { progress: true }), message('3', { progress: true }),
    message('4', { progress: true, at: new Date(2026, 0, 2, 12).getTime() }), message('5')]
  expect(groupChat(messages).map(group => group.messages.map(m => m.id))).toEqual([['1'], ['2', '3'], ['4'], ['5']])
})

it('reconciles only new user messages with the submitted text', () => {
  const at = Date.now()
  const pending = { text: 'Hello', at, known: ['old'], sending: true }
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
