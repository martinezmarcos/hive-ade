import { describe, expect, it } from 'vitest'
import { StatusBoard } from './status'

const after = (...reports: string[]) => {
  const board = new StatusBoard()
  for (const report of reports) board.apply(report)
  return board.status
}

describe('program status', () => {
  it('puts a question anywhere first, then work, then the root', () => {
    expect(after('state=working', 'state=blocked:id=ses_1/sub:kind=permission')).toEqual({ state: 'blocked', ids: ['ses_1/sub'] })
    expect(after('state=done', 'state=working:id=sub').state).toBe('working')
    expect(after('state=idle', 'state=done:id=sub').state).toBe('idle')
  })
  it('clears a record with what is under it, and everything without an id', () => {
    const reports = ['state=idle', 'state=blocked:id=a/b', 'state=working:id=ab']
    expect(after(...reports, 'state=clear:id=a')).toEqual({ state: 'working', ids: ['ab'] })
    expect(after(...reports, 'state=clear')).toEqual({ state: null, ids: [] })
  })
  it('ignores what it does not understand, and says when nothing changed', () => {
    const board = new StatusBoard()
    expect(board.apply('state=working:app=x:title=aGk=')).toBe(true)
    expect(board.apply('state=working:app=x:title=b3RoZXI=')).toBe(false)
    for (const bad of ['state=dancing', 'nonsense', 'state=blocked:id=a b', 'state=blocked:id=', `state=blocked:msg=${'x'.repeat(5000)}`]) expect(board.apply(bad)).toBe(false)
    expect(board.status).toEqual({ state: 'working', ids: [] })
  })
  it('does not grow without end', () => {
    expect(after(...Array.from({ length: 1000 }, (_, i) => `state=idle:id=n${i}`)).ids).toHaveLength(256)
  })
})
