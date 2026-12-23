import { describe, expect, it } from 'vitest'
import { HARNESS_PRESETS } from '@shared/contract'
import { checkCount, checksLabel, draftChanged, fittingHarnesses, harnessDraft } from './harnessRules'

const global = { ...harnessDraft(HARNESS_PRESETS[0]!.input), id: 'global' }
const local = { ...global, id: 'local', projectId: 'a' }
const removed = { ...global, id: 'removed', projectId: 'gone' }

describe('harness rules', () => {
  it('offers global and matching harnesses only with an available Claude and a worktree project', () => {
    const harnesses = [global, local, removed]
    expect(fittingHarnesses(harnesses, 'a', true)).toEqual([global, local])
    expect(fittingHarnesses(harnesses, 'b', true)).toEqual([global])
    expect(fittingHarnesses(harnesses, 'a', false)).toEqual([])
    expect(fittingHarnesses(harnesses, undefined, true)).toEqual([])
  })

  it('copies a preset or saved harness into an independent input and detects edits', () => {
    const draft = harnessDraft(local)
    expect(draft).not.toHaveProperty('id')
    expect(draft).toMatchObject({ projectId: 'a', name: local.name, instructions: local.instructions })
    expect(draftChanged(draft, harnessDraft(local))).toBe(false)
    expect(draftChanged(draft, { ...draft, retries: 0 })).toBe(true)
    expect(harnessDraft(local, true).name).toBe(local.name + ' copy')
    expect(harnessDraft()).toMatchObject({ projectId: null, model: null, canEdit: true, checks: '', retries: 3 })
  })

  it('counts only nonempty commands and gives every check outcome a word label', () => {
    expect(checkCount('npm test\n \n npm run lint\r\n')).toBe(2)
    expect(checkCount(' \n')).toBe(0)
    expect(checksLabel(undefined)).toBeUndefined()
    expect(checksLabel('running')).toBe('Running checks')
    expect(checksLabel('passed')).toBe('Checks passed')
    expect(checksLabel('failed')).toBe('Checks failed')
  })
})
