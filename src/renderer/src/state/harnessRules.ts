import { MAX_MEMBER_INSTRUCTIONS, type HarnessMember, type Harness, type HarnessChecks, type HarnessInput } from '@shared/contract'

export function fittingHarnesses(harnesses: Harness[], projectId: string | undefined, claudeAvailable: boolean) {
  return projectId && claudeAvailable ? harnesses.filter(h => h.projectId === null || h.projectId === projectId) : []
}

export function harnessDraft(source?: HarnessInput | Harness, duplicate = false): HarnessInput {
  const { name, description, projectId, instructions, model, canEdit, checks, retries, members } = source ?? {
    name: '', description: '', projectId: null, instructions: '', model: null, canEdit: true, checks: '', retries: 3, members: []
  }
  return { name: duplicate ? name + ' copy' : name, description, projectId, instructions, model, canEdit, checks, retries, members: (members ?? []).map(member => ({ ...member })) }
}

export const draftChanged = (initial: HarnessInput, draft: HarnessInput) =>
  JSON.stringify(harnessDraft(initial)) !== JSON.stringify(harnessDraft(draft))

export const checkCount = (checks: string) => checks.split('\n').filter(line => line.trim()).length

export function checksLabel(checks: HarnessChecks | undefined) {
  return checks ? { running: 'Running checks', passed: 'Checks passed', failed: 'Checks failed' }[checks] : undefined
}

export function copyMember(source?: HarnessInput): HarnessMember {
  const { name, description, instructions, model, canEdit } = source ?? {
    name: '', description: '', instructions: '', model: null, canEdit: false
  }
  return { name, description, instructions, model, canEdit }
}

export const copyMemberError = (source: HarnessInput) =>
  source.instructions.length > MAX_MEMBER_INSTRUCTIONS ? `Instructions exceed ${MAX_MEMBER_INSTRUCTIONS} characters.` : undefined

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
    name: !member.name.trim() ? 'Enter a name.' : !name ? 'Use a name with letters or numbers.' : member.name.trim().length > 40 ? 'Use up to 40 characters.' : members.some((other, i) => i < index && callName(other.name) === name) ? 'This name is already used.' : undefined,
    description: !member.description.trim() ? 'Say when to call it.' : member.description.trim().length > 200 ? 'Use up to 200 characters.' : undefined,
    instructions: !member.instructions.trim() ? 'Enter instructions.' : member.instructions.trim().length > MAX_MEMBER_INSTRUCTIONS ? `Use up to ${MAX_MEMBER_INSTRUCTIONS} characters.` : undefined,
    model: member.model !== null && !/^[\w@][\w.:@/\[\]-]{0,99}$/.test(member.model.trim()) ? 'Enter a valid model name.' : undefined
  }
}
