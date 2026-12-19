import { describe, expect, it } from 'vitest'
import { locateComment } from './review'
import type { ReviewComment } from '@shared/contract'

const comment: ReviewComment = { id: '1', path: 'a', side: 'before', startLine: 3, endLine: 4, quote: 'a\nb', text: 'Check this' }
describe('review comment location', () => {
  it('prefers the original sequence', () => expect(locateComment(comment, 'a\nb\na\nb')).toEqual({ startLine: 3, endLine: 4 }))
  it('moves to the nearest complete sequence', () => expect(locateComment(comment, 'a\nb\nx\na\nb')).toEqual({ startLine: 4, endLine: 5 }))
  it('marks partial matches outdated', () => expect(locateComment(comment, 'a\nx\nb')).toBeNull())
})
