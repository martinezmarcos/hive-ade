import { describe, expect, it } from 'vitest'
import { defaultReviewTarget, locateComment } from './review'
import type { ReviewComment } from '@shared/contract'

const comment: ReviewComment = { id: '1', path: 'a', side: 'before', startLine: 3, endLine: 4, quote: 'a\nb', text: 'Check this' }
describe('review comment location', () => {
  it('prefers the original sequence', () => expect(locateComment(comment, 'a\nb\na\nb')).toEqual({ startLine: 3, endLine: 4 }))
  it('moves to the nearest complete sequence', () => expect(locateComment(comment, 'a\nb\nx\na\nb')).toEqual({ startLine: 4, endLine: 5 }))
  it('marks partial matches outdated', () => expect(locateComment(comment, 'a\nx\nb')).toBeNull())
})

describe('review target selection', () => {
  const targets = [
    { id: 'busy', disabled: true },
    { id: 'idle', disabled: false },
    { id: 'done', disabled: false },
    { id: 'new:claude', disabled: false }
  ]
  it('prefers an available last active agent', () => expect(defaultReviewTarget(targets, 'done')).toBe('done'))
  it('skips a busy last active agent', () => expect(defaultReviewTarget(targets, 'busy')).toBe('idle'))
  it('falls back to a new agent or no selection', () => {
    expect(defaultReviewTarget([targets[0]!, targets[3]!], 'busy')).toBe('new:claude')
    expect(defaultReviewTarget([targets[0]!], 'busy')).toBe('')
  })
})
