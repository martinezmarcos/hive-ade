import { BOT_FACES, HARNESS_PRESETS, MAX_DESCRIPTION, MAX_HARNESS_NAME, MAX_MEMBER_INSTRUCTIONS, MAX_MEMBER_NAME, type AgentState, type BotAgent, type BotFace, type HarnessMember, type Harness, type HarnessChecks, type HarnessInput, type HarnessModel, type TerminalInfo } from '@shared/contract'

/** `ready`: whether the agent of a bot is installed and on. */
export function fittingHarnesses(harnesses: Harness[], projectId: string | undefined, ready: (agentId: BotAgent) => boolean) {
  return projectId ? harnesses.filter(h => (h.projectId === null || h.projectId === projectId) && ready(h.agentId)) : []
}

export function harnessDraft(source?: HarnessInput | Harness, duplicate = false): HarnessInput {
  const { name, agentId, face, description, projectId, instructions, model, accountId, canEdit, connectors, checks, retries, members } = source ?? {
    name: '', agentId: 'claude', face: BOT_FACES[0]!, description: '', projectId: null, instructions: '', model: null, accountId: null, canEdit: true, connectors: true, checks: '', retries: 3, members: []
  }
  return { name: duplicate ? name.slice(0, MAX_HARNESS_NAME - ' copy'.length).trimEnd() + ' copy' : name, agentId, face, description, projectId, instructions, model, accountId, canEdit, connectors, checks, retries, members: (members ?? []).map(member => ({ ...member })) }
}

/** Aliases that every Claude Code takes, for when it does not say which models it has. */
export const USUAL_MODELS: HarnessModel[] = [
  { id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }, { id: 'haiku', name: 'Haiku' }, { id: 'fable', name: 'Fable' }
]
export const modelName = (models: HarnessModel[], id: string) => models.find(m => m.id === id)?.name ?? id

/** One that was saved and is no longer offered stays, so opening a harness never changes it. */
export const modelOptions = (models: HarnessModel[], chosen: string | null, none: string) => [
  { value: '', label: none },
  ...models.map(m => ({ value: m.id, label: m.name })),
  ...(chosen && !models.some(m => m.id === chosen) ? [{ value: chosen, label: chosen }] : [])
]

export const draftChanged = (initial: HarnessInput, draft: HarnessInput) =>
  JSON.stringify(harnessDraft(initial)) !== JSON.stringify(harnessDraft(draft))

/** One that leads others is a team, with one goal. One alone is a bot, with one focus. */
export const isTeam = (h: Pick<HarnessInput, 'members'>) => h.members.length > 0

/** One that no other has, while there are any left. */
export const freshFace = (taken: Pick<HarnessInput, 'face'>[]): BotFace => {
  const same = (face: BotFace) => (h: Pick<HarnessInput, 'face'>) => h.face.piece === face.piece && h.face.color === face.color
  return BOT_FACES.find(face => !taken.some(same(face))) ?? BOT_FACES[taken.length % BOT_FACES.length]!
}

/** What a bot is doing, from its terminals. Null when none is open. */
export function botState(id: string, terminals: Pick<TerminalInfo, 'harness' | 'agent' | 'exitCode' | 'checks'>[]): AgentState | null {
  const states = terminals.filter(t => t.harness?.id === id && t.exitCode === null).map(t => t.checks === 'running' ? 'working' : t.agent?.state)
  return (['needs-input', 'working', 'done'] as const).find(state => states.includes(state)) ?? (states.length ? 'idle' : null)
}

export const checkCount = (checks: string) => checks.split('\n').filter(line => line.trim()).length

export function checksLabel(checks: HarnessChecks | undefined) {
  return checks ? { running: 'Running checks', passed: 'Checks passed', failed: 'Checks failed' }[checks] : undefined
}

export function copyMember(source?: HarnessInput): HarnessMember {
  const { name, description, instructions, model, canEdit } = source ?? {
    name: '', description: '', instructions: '', model: null, canEdit: false
  }
  return { botId: null, name, description, instructions, model, canEdit }
}

/** A bot of the user in a team. It is told apart by its id, so it changes there when it changes here. */
export const linkMember = (bot: Harness): HarnessMember => ({ botId: bot.id, name: bot.name.slice(0, MAX_MEMBER_NAME), description: bot.description, instructions: '', model: null, canEdit: bot.canEdit })

/** Why a bot cannot join a team, if it cannot. */
export function linkError(bot: Harness, team: HarnessInput): string | undefined {
  if (team.members.some(m => m.botId === bot.id)) return 'It is in the team.'
  if (bot.projectId !== null && bot.projectId !== team.projectId) return 'It is for another project.'
}

/** Whether a bot works in a process of its own, beside the lead. `active` is the Claude login in use. */
export const worksApart = (bot: Harness, team: HarnessInput, active: string | undefined) =>
  bot.agentId !== 'claude' || (bot.accountId ?? active) !== (team.accountId ?? active) || bot.instructions.length > MAX_MEMBER_INSTRUCTIONS

export const copyMemberError = (source: HarnessInput) =>
  source.instructions.length > MAX_MEMBER_INSTRUCTIONS ? `Instructions exceed ${MAX_MEMBER_INSTRUCTIONS} characters.` : undefined

/** Presets that can join a team, other than its own lead. One that the user saved under the same name is offered as theirs instead. */
export const presetMembers = (saved: Harness[], lead: string): HarnessInput[] =>
  HARNESS_PRESETS.map(p => p.input).filter(p => !p.members.length && !copyMemberError(p) && p.name !== lead && !saved.some(h => h.name === p.name))

export const teamSizeLabel = (h: HarnessInput) => h.members.length ? `Team of ${h.members.length + 1}` : undefined

export const teamLeadLabel = (h: HarnessInput) => {
  const names = h.members.map(m => m.name)
  if (!names.length) return undefined
  return 'Leads ' + (names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names.at(-1))
}

// Members are called by their normalized names in the agent runtime.
const callName = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Of two with the same name, the later one is wrong: the other was there first. */
export function memberErrors(members: HarnessMember[], index: number) {
  const member = members[index]!
  const name = callName(member.name)
  return {
    name: !member.name.trim() ? 'Enter a name.' : !name ? 'Use a name with letters or numbers.' : member.name.trim().length > MAX_MEMBER_NAME ? `Use up to ${MAX_MEMBER_NAME} characters.` : members.some((other, i) => i < index && callName(other.name) === name) ? 'This name is already used.' : undefined,
    description: !member.description.trim() ? 'Say when to call it.' : member.description.trim().length > MAX_DESCRIPTION ? `Use up to ${MAX_DESCRIPTION} characters.` : undefined,
    instructions: member.botId !== null ? undefined : !member.instructions.trim() ? 'Enter instructions.' : member.instructions.trim().length > MAX_MEMBER_INSTRUCTIONS ? `Use up to ${MAX_MEMBER_INSTRUCTIONS} characters.` : undefined
  }
}
