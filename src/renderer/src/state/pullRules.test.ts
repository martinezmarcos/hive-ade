import { describe, expect, it } from 'vitest'
import type { GitChange, GitStatus, PullDetail, PullRequest } from '@shared/contract'
import { branchPull, mergeQuestion, mergeReason, needsPullPolling, pullButton, uncommittedCount } from './pullRules'

const pull: PullRequest = {
  projectId: 'project', number: 42, title: '<test>', url: 'https://github.com/acme/repo/pull/42',
  branch: 'feature', state: 'open', review: null, checks: null, updatedAt: 1
}
const detail: PullDetail = {
  pull, base: 'main', additions: 5, deletions: 2, checks: [], merge: 'ready', methods: ['squash'], head: 'abc'
}

describe('pull request actions', () => {
  it('matches open or draft pull requests by project and branch', () => {
    expect(branchPull([pull], 'other', 'feature')).toBeUndefined()
    expect(branchPull([pull], 'project', 'main')).toBeUndefined()
    expect(branchPull([{ ...pull, state: 'merged' }], 'project', 'feature')).toBeUndefined()
    expect(branchPull([{ ...pull, state: 'draft' }], 'project', 'feature')?.number).toBe(42)
  })
  it('labels creation and existing pull requests with state and checks', () => {
    expect(pullButton(undefined)).toBe('Create pull request')
    expect(pullButton({ ...pull, state: 'draft', checks: 'running' })).toBe('#42 · draft · Checks running')
  })
  it('only allows an open, ready pull with an allowed method', () => {
    expect(mergeReason(detail, 'squash')).toBe('')
    expect(mergeReason(detail, 'merge')).toBeTruthy()
    expect(mergeReason({ ...detail, methods: [] }, undefined)).toBeTruthy()
    for (const merge of ['blocked', 'behind', 'conflicts', 'unknown'] as const)
      expect(mergeReason({ ...detail, merge }, 'squash')).toBeTruthy()
    for (const state of ['closed', 'merged', 'draft'] as const)
      expect(mergeReason({ ...detail, pull: { ...pull, state } }, 'squash')).toBeTruthy()
  })
  it('allows nonrequired failed checks but warns in the confirmation', () => {
    const failing: PullDetail = { ...detail, checks: [{ name: 'CI', state: 'failing', url: null }] }
    expect(mergeReason(failing, 'squash')).toBe('')
    expect(mergeQuestion(failing, 'squash')).toContain('checks are failing')
    expect(mergeQuestion(failing, 'squash')).toContain('#42 · <test>')
    expect(mergeQuestion(failing, 'squash')).toContain('Squash and merge into main')
  })
  it('polls pending checks or unknown mergeability', () => {
    expect(needsPullPolling(detail)).toBe(false)
    expect(needsPullPolling({ ...detail, merge: 'unknown' })).toBe(true)
    expect(needsPullPolling({ ...detail, checks: [{ name: 'CI', state: 'running', url: null }] })).toBe(true)
  })
  it('counts partly staged files only once', () => {
    const change: GitChange = { path: 'a', previousPath: null, status: 'modified', additions: 1, deletions: 0 }
    const status: GitStatus = { branch: 'feature', upstream: null, ahead: 0, behind: 0, operation: null,
      staged: [change], unstaged: [change, { ...change, path: 'b' }] }
    expect(uncommittedCount(status)).toBe(2)
  })
})
