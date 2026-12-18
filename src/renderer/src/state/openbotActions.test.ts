import { expect, it } from 'vitest'
import type { OpenBotQuestion } from '@shared/contract'
import { answersComplete, canAllow, inboxDraft, worktreeDraft } from './openbotActions'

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
