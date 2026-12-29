import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { claudeAnswer, codexAnswer, hasConversation, lastAnswer } from './last-answer'

let home: string
beforeEach(() => void (home = mkdtempSync(join(tmpdir(), 'hive-answer-'))))
afterEach(() => rmSync(home, { recursive: true, force: true }))

const lines = (...entries: object[]) => entries.map((entry) => JSON.stringify(entry))
const user = (content: unknown, rest = {}) => ({ type: 'user', message: { content }, ...rest })
const says = (text: string, rest = {}) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, ...rest })
const uses = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }] } }
const result = user([{ type: 'tool_result', tool_use_id: 't', content: 'ok' }])

it('takes what Claude Code said last, and nothing from a turn that goes on', () => {
  const turn = [user('look'), says('I will look.'), uses, result, says('Two bugs.')]
  expect(claudeAnswer(lines(...turn))).toBe('Two bugs.')
  expect(claudeAnswer(lines(...turn, says('from a subagent', { isSidechain: true }), user('note', { isMeta: true })))).toBe('Two bugs.')
  expect(claudeAnswer(lines(...turn.slice(0, 3)))).toBeNull()
  expect(claudeAnswer(lines(...turn, user('and now this')))).toBeNull()
  expect(claudeAnswer(['{"cut', '', ...lines(...turn)])).toBe('Two bugs.')
})

const codex = (type: string, rest = {}) => ({ type: 'event_msg', payload: { type, ...rest } })
it('takes what Codex said last, also when the turn before was stopped', () => {
  const done = [codex('task_started'), codex('task_complete', { last_agent_message: 'Fine.' })]
  expect(codexAnswer(lines(...done))).toBe('Fine.')
  expect(codexAnswer(lines(...done, codex('task_started')))).toBeNull()
  expect(codexAnswer(lines(...done, codex('task_started'), codex('turn_aborted')))).toBeNull()
  expect(codexAnswer(lines(codex('task_complete', { last_agent_message: null })))).toBeNull()
})

it('finds the conversation in the login the agent runs with', async () => {
  const work = join(home, 'work')
  mkdirSync(join(work, 'projects', '-shop'), { recursive: true })
  writeFileSync(join(work, 'projects', '-shop', 'abc-1.jsonl'), lines(user('look'), says('From work.')).join('\n') + '\n')
  mkdirSync(join(home, '.codex', 'sessions', '2026', '12', '28'), { recursive: true })
  writeFileSync(join(home, '.codex', 'sessions', '2026', '12', '28', 'rollout-2026-12-28T10-00-00-abc-2.jsonl'), lines(codex('task_complete', { last_agent_message: 'From Codex.' })).join('\n') + '\n')
  expect(await lastAnswer('claude', 'abc-1', { HOME: home, CLAUDE_CONFIG_DIR: work })).toBe('From work.')
  expect(await lastAnswer('claude', 'abc-1', { HOME: home })).toBeNull()
  expect(await lastAnswer('codex', 'abc-2', { HOME: home })).toBe('From Codex.')
  expect(await lastAnswer('codex', '../abc-2', { HOME: home })).toBeNull()
})

it('reads OpenCode, with its parts apart or inside the message', async () => {
  mkdirSync(join(home, '.local', 'share', 'opencode'), { recursive: true })
  const db = new DatabaseSync(join(home, '.local', 'share', 'opencode', 'opencode.db'))
  db.exec('create table session_message (id text, session_id text, type text, seq integer, data text); create table session_part (message_id text, ordinal integer, data text)')
  let seq = 0
  const add = (type: string, data: object, session = 'ses_1') => void db.prepare('insert into session_message values (?, ?, ?, ?, ?)').run(`m${++seq}`, session, type, seq, JSON.stringify(data))
  const read = () => lastAnswer('opencode', 'ses_1', { HOME: home })
  add('user', {})
  expect(await read()).toBeNull()
  add('assistant', { finish: 'tool-calls', content: [{ type: 'text', text: 'Looking.' }] })
  expect(await read()).toBeNull()
  add('assistant', { finish: 'stop', content: [{ type: 'reasoning', text: 'hm' }, { type: 'text', text: 'Old way.' }] })
  add('idle', {})
  add('assistant', { finish: 'stop', content: [{ type: 'text', text: 'Another one.' }] }, 'ses_2')
  expect(await read()).toBe('Old way.')
  add('assistant', { finish: 'stop', content: [] })
  const part = db.prepare('insert into session_part values (?, ?, ?)')
  part.run('m6', 1, JSON.stringify({ type: 'text', text: 'New way.' }))
  part.run('m6', 0, JSON.stringify({ type: 'reasoning', text: 'hm' }))
  expect(await read()).toBe('New way.')
  expect(await hasConversation('opencode', 'ses_1', { HOME: home })).toBe(true)
  expect(await hasConversation('opencode', 'ses_9', { HOME: home })).toBe(false)
  db.close()
})
