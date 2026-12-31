import { describe, expect, it } from 'vitest'
import { BOT_FACES, BOT_PIECES, faceFor, HARNESS_PRESETS, MAX_HARNESS_NAME, MAX_MEMBER_INSTRUCTIONS } from '@shared/contract'
import { botState, linkError, linkMember, worksApart, freshFace, isTeam, checkCount, checksLabel, copyMember, copyMemberError, draftChanged, fittingHarnesses, harnessDraft, memberErrors, modelOptions, presetMembers, teamLeadLabel, teamSizeLabel } from './harnessRules'

const global = { ...harnessDraft(HARNESS_PRESETS[0]!.input), id: 'global' }
const local = { ...global, id: 'local', projectId: 'a' }
const removed = { ...global, id: 'removed', projectId: 'gone' }

describe('harness rules', () => {
  it('offers global and matching harnesses only with an available Claude and a worktree project', () => {
    const harnesses = [global, local, removed]
    expect(fittingHarnesses(harnesses, 'a', () => true)).toEqual([global, local])
    expect(fittingHarnesses(harnesses, 'b', () => true)).toEqual([global])
    expect(fittingHarnesses(harnesses, 'a', () => false)).toEqual([])
    expect(fittingHarnesses(harnesses, undefined, () => true)).toEqual([])
  })

  it('copies a preset or saved harness into an independent input and detects edits', () => {
    const draft = harnessDraft(local)
    expect(draft).not.toHaveProperty('id')
    expect(draft).toMatchObject({ projectId: 'a', name: local.name, instructions: local.instructions })
    expect(draftChanged(draft, harnessDraft(local))).toBe(false)
    expect(draftChanged(draft, { ...draft, retries: 0 })).toBe(true)
    expect(harnessDraft(local, true).name).toBe(local.name + ' copy')
    expect(harnessDraft({ ...local, name: 'x'.repeat(MAX_HARNESS_NAME) }, true).name).toHaveLength(MAX_HARNESS_NAME)
    expect(harnessDraft()).toMatchObject({ projectId: null, model: null, canEdit: true, checks: '', retries: 3 })
  })

  it('offers for a team the presets for one agent, that are valid members and not there already', () => {
    const names = (saved: typeof global[], lead: string) => presetMembers(saved, lead).map(p => p.name)
    expect(names([], '')).toContain('Code Reviewer')
    expect(names([], '')).not.toContain('Ship a Change')
    expect(names([], 'Bug Fixer')).not.toContain('Bug Fixer')
    expect(names([{ ...global, name: 'Code Reviewer' }], '')).not.toContain('Code Reviewer')
    for (const p of presetMembers([], '')) expect(Object.values(memberErrors([copyMember(p)], 0)).filter(Boolean)).toEqual([])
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

describe('team rules', () => {
  const preset = HARNESS_PRESETS[0]!.input

  it('copies every member independently and includes changes in draft comparison', () => {
    const draft = harnessDraft(preset)
    const saved = harnessDraft(draft)
    const duplicate = harnessDraft(saved, true)
    duplicate.members[0]!.name = 'Different'
    expect(saved.members[0]!.name).toBe('Builder')
    draft.members[0]!.instructions = 'New instructions'
    expect(preset.members[0]!.instructions).not.toBe('New instructions')
    expect(draftChanged(saved, draft)).toBe(true)
    expect(harnessDraft().members).toEqual([])
  })

  it('labels teams with the lead included in the count', () => {
    expect(teamSizeLabel(preset)).toBe('Team of 4')
    expect(teamLeadLabel(preset)).toBe('Leads Builder, Reviewer and Tester')
    expect(teamLeadLabel(harnessDraft())).toBeUndefined()
    expect(teamSizeLabel(harnessDraft())).toBeUndefined()
  })

  it('copies only member fields and refuses long source instructions', () => {
    const source = { ...preset, instructions: 'x'.repeat(MAX_MEMBER_INSTRUCTIONS) }
    expect(copyMember(source)).toEqual({ botId: null,
      name: source.name, instructions: source.instructions, description: source.description,
      model: source.model, canEdit: source.canEdit
    })
    expect(copyMemberError(source)).toBeUndefined()
    expect(copyMemberError({ ...source, instructions: source.instructions + 'x' })).toContain(String(MAX_MEMBER_INSTRUCTIONS))
  })

  it('reports required fields and names that collide when called', () => {
    const empty = copyMember()
    expect(memberErrors([empty], 0)).toMatchObject({
      name: 'Enter a name.', description: 'Say when to call it.', instructions: 'Enter instructions.'
    })
    const member = { ...preset.members[0]!, name: 'Build é!' }
    const other = { ...member, name: 'build-e' }
    expect(memberErrors([member, other], 0).name).toBeUndefined()
    expect(memberErrors([member, other], 1).name).toBe('This name is already used.')
    expect(Object.values(memberErrors([member], 0)).some(Boolean)).toBe(false)
    expect(memberErrors([{ ...member, instructions: ' '.repeat(10) }], 0).instructions).toBeTruthy()
  })

  it('keeps a model that is no longer offered', () => {
    const models = [{ id: 'opus', name: 'Opus 5.6' }]
    expect(modelOptions(models, 'opus', 'The usual one').map(o => o.label)).toEqual(['The usual one', 'Opus 5.6'])
    expect(modelOptions(models, 'claude-old', 'The usual one').at(-1)).toEqual({ value: 'claude-old', label: 'claude-old' })
  })
})

describe('bots', () => {
  it('spreads faces over every piece, and gives a new bot one that nobody has', () => {
    const faces = Array.from({ length: 400 }, (_, i) => faceFor('h-' + i))
    expect(new Set(faces.map(f => f.piece)).size).toBe(BOT_PIECES.length)
    const taken = BOT_FACES.slice(0, 3).map(face => ({ face }))
    expect(freshFace(taken)).toEqual(BOT_FACES[3])
    expect(new Set(BOT_FACES.map(f => f.piece + f.color)).size).toBe(BOT_FACES.length)
    expect(BOT_FACES).toContainEqual(freshFace(BOT_FACES.map(face => ({ face }))))
  })
  it('tells what needs the user first, from all the terminals of a bot', () => {
    const terminal = (state: 'needs-input' | 'working' | 'done' | 'idle', id = 'a', exitCode: number | null = null) => ({ exitCode, harness: { id, name: '' }, agent: { id: 'claude' as const, state, accountId: null, since: 0 } })
    expect(botState('a', [])).toBeNull()
    expect(botState('a', [terminal('working', 'b'), terminal('done', 'a', 1)])).toBeNull()
    expect(botState('a', [terminal('done'), terminal('working')])).toBe('working')
    expect(botState('a', [terminal('working'), terminal('needs-input')])).toBe('needs-input')
    expect(botState('a', [terminal('idle')])).toBe('idle')
    expect(botState('a', [{ ...terminal('done'), checks: 'running' }])).toBe('working')
    expect(isTeam(HARNESS_PRESETS[0]!.input)).toBe(true)
  })
})
describe('bots in a team', () => {
  const team = harnessDraft()
  const bot = { ...harnessDraft(), id: 'b', name: 'Rex', instructions: 'x', description: 'Reviews' }
  it('are linked once, and only in a project they are for', () => {
    expect(linkMember(bot)).toMatchObject({ botId: 'b', name: 'Rex', description: 'Reviews', instructions: '' })
    expect(memberErrors([linkMember(bot)], 0).instructions).toBeUndefined()
    expect(linkError(bot, team)).toBeUndefined()
    expect(linkError(bot, { ...team, members: [linkMember(bot)] })).toContain('in the team')
    expect(linkError({ ...bot, projectId: 'p' }, team)).toContain('another project')
    expect(linkError({ ...bot, projectId: 'p' }, { ...team, projectId: 'p' })).toBeUndefined()
  })
  it('stay linked when duplicating a team, with independent roles in the copy', () => {
    const original = { ...local, members: [...local.members, linkMember(bot)] }
    const copy = harnessDraft(original, true)
    expect(copy).not.toHaveProperty('id')
    expect(copy.members).toEqual(original.members)
    expect(copy.members.at(-1)!.botId).toBe(bot.id)
    copy.members.at(-1)!.description = 'Checks releases'
    expect(original.members.at(-1)!.description).toBe('Reviews')
  })
  it('work apart with another login, another agent or a long role', () => {
    expect(worksApart(bot, team, 'home')).toBe(false)
    expect(worksApart({ ...bot, accountId: 'home' }, team, 'home')).toBe(false)
    expect(worksApart({ ...bot, accountId: 'work' }, team, 'home')).toBe(true)
    expect(worksApart(bot, { ...team, accountId: 'work' }, 'home')).toBe(true)
    expect(worksApart({ ...bot, agentId: 'codex' }, team, 'home')).toBe(true)
    expect(worksApart({ ...bot, instructions: 'x'.repeat(MAX_MEMBER_INSTRUCTIONS + 1) }, team, 'home')).toBe(true)
  })
})
