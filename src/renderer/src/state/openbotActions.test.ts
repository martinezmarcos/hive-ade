import { expect, it } from 'vitest'
import type { OpenBotQuestion, OpenBotRequest } from '@shared/contract'
import { answersComplete, approvalDetails, canAllow, inboxDraft, openBotButtonLabel, openBotMainAction, openBotMessageNote, openBotMessageSetup, openBotQuestionNote, openBotSendNote, worktreeDraft } from './openbotActions'

const question = (id: string, patch: Partial<OpenBotQuestion> = {}): OpenBotQuestion => ({
  id, text: 'Choose', title: '', detail: null,
  options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiple: false, ...patch
})

it('requires a valid answer to every part, including typed answers and multiple choices', () => {
  const questions = [question('one'), question('many', { multiple: true }), question('text', { options: null })]
  const valid = { one: ['A'], many: ['A', 'B'], text: ['Some text'] }
  expect(answersComplete(questions, valid)).toBe(true)
  expect(answersComplete(questions, { ...valid, many: ['B'] })).toBe(true)
  for (const invalid of [{ one: [] }, { one: ['A', 'B'] }, { many: ['A', 'A'] }, { many: ['C'] }, { text: [' '] }])
    expect(answersComplete(questions, { ...valid, ...invalid })).toBe(false)
  expect(answersComplete(questions, { one: ['A'], many: ['B'] })).toBe(false)
  expect(answersComplete([], {})).toBe(false)
})

it('allows approval only after 600ms from showing the current request', () => {
  expect(canAllow(1000, 1599)).toBe(false)
  expect(canAllow(1000, 1600)).toBe(true)
  expect(canAllow(1599, 1600)).toBe(false)
})

it('drafts only the selected item title and link or the worktree folder and branch', () => {
  const item = { title: 'Fix payroll', url: 'https://example.org/42', body: 'private body', comments: ['private comment'] }
  expect(inboxDraft(item)).toBe('Fix payroll\nhttps://example.org/42')
  const tree = { path: '/repo', branch: 'fix/payroll', name: 'ignored' }
  expect(worktreeDraft(tree)).toBe('Folder: /repo\nBranch: fix/payroll')
  expect(worktreeDraft({ path: '/repo', branch: null })).toBe('Folder: /repo')
})

it('only shows requested approval details and explains an unknown file-change folder', () => {
  const approval: Extract<OpenBotRequest, { kind: 'approval' }> = {
    id: 'approval', kind: 'approval', about: 'command', command: 'ls', cwd: null, folder: null,
    reason: '', read: [], write: [], network: false
  }
  expect(approvalDetails(approval)).toEqual([])
  expect(approvalDetails({ ...approval, about: 'file-change' })).toEqual([
    { label: 'Folder to change', value: 'OpenBot does not know' }
  ])
  expect(approvalDetails({
    ...approval, cwd: '/workspace', folder: '/workspace/src', reason: 'Full reason',
    read: ['/first', '/second'], write: ['/third'], network: true
  })).toEqual([
    { label: 'Working folder', value: '/workspace' },
    { label: 'Folder to change', value: '/workspace/src' },
    { label: 'Reason', value: 'Full reason' },
    { label: 'Read paths', value: ['/first', '/second'] },
    { label: 'Write paths', value: ['/third'] },
    { label: 'Network', value: 'Requested' }
  ])
})

it('explains how to message an unreachable agent when OpenBot is running or closed', () => {
  const ada = { name: 'Ada', reachable: false, state: 'idle' as const }
  expect(openBotMessageNote(ada, 'running')).toBeNull()
  expect(openBotMessageSetup(ada, 'running')).toEqual({
    title: 'Turn on messages for Ada',
    instructions: 'In OpenBot, open the settings of Ada, go to Permissions, and turn on Local scripts.',
    warning: 'Any program on this computer can then message it too, and answer its approvals.',
    followup: 'The message box appears here right after.'
  })
  expect(openBotMessageSetup(ada, 'closed')).toBeNull()
  expect(openBotMessageSetup({ ...ada, reachable: true }, 'running')).toBeNull()
  expect(openBotMessageSetup(ada, 'absent')).toBeNull()
  expect(openBotMessageNote(ada, 'closed')).toBe('Open OpenBot to message Ada.')
  expect(openBotMessageNote({ ...ada, reachable: true }, 'running')).toBeNull()
  expect(openBotMessageNote(ada, 'absent')).toBeNull()
})

it('keeps question guidance available and enables message setup when running', () => {
  const ada = { name: 'Ada', reachable: false, state: 'needs-input' as const }
  expect(openBotMessageNote(ada, 'running')).toBeNull()
  expect(openBotMessageSetup(ada, 'running')?.title).toBe('Turn on messages for Ada')
  expect(openBotQuestionNote(ada, 'running')).toContain('Local scripts')
  expect(openBotMessageNote(ada, 'closed')).toBeNull()
  expect(openBotQuestionNote(ada, 'closed')).toBe('Open OpenBot to answer Ada.')
  expect(openBotQuestionNote({ ...ada, reachable: true }, 'running')).toBeNull()
})

it('uses Show OpenBot as a secondary action while running and Open OpenBot as the primary action while closed', () => {
  const ada = { reachable: false, state: 'idle' as const, requests: [] }
  expect(openBotButtonLabel('running')).toBe('Show OpenBot')
  expect(openBotButtonLabel('closed')).toBe('Open OpenBot')
  expect(openBotMainAction(ada, 'running')).toEqual({ label: 'Show OpenBot', primary: false })
  expect(openBotMainAction({ ...ada, reachable: true }, 'running')).toEqual({ label: 'Show OpenBot', primary: false })
  expect(openBotMainAction(ada, 'closed')).toEqual({ label: 'Open OpenBot', primary: true })
})

it('avoids redundant OpenBot actions when a question already needs an external answer', () => {
  const ada = { reachable: false, state: 'needs-input' as const, requests: [] }
  expect(openBotMainAction(ada, 'closed')).toBeNull()
  expect(openBotMainAction(ada, 'running')).toEqual({ label: 'Show OpenBot', primary: false })
  expect(openBotMainAction({ ...ada, reachable: true }, 'running')).toBeNull()
  expect(openBotMainAction({ ...ada, reachable: true, requests: [{ kind: 'elsewhere', id: 'q' }] }, 'running')).toBeNull()
  expect(openBotMainAction({ ...ada, reachable: true, requests: [{ kind: 'question', id: 'q', questions: [question('one')] }] }, 'running')).toEqual({ label: 'Show OpenBot', primary: false })
})

it('shows dialog guidance until a reachable agent arrives', () => {
  expect(openBotSendNote('running', 0)).toBe('To message agents from Hive, open their settings in OpenBot and turn on Local scripts under Permissions. Any program on this computer can then message them too, and answer their approvals.')
  expect(openBotSendNote('closed', 0)).toBe('Open OpenBot to message your agents.')
  expect(openBotSendNote('running', 1)).toBeNull()
  expect(openBotSendNote('absent', 0)).toBe('No OpenBot agents are available.')
})
