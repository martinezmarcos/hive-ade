import type { Harness, HarnessChecks, HarnessInput } from '@shared/contract'

export function fittingHarnesses(harnesses: Harness[], projectId: string | undefined, claudeAvailable: boolean) {
  return projectId && claudeAvailable ? harnesses.filter(h => h.projectId === null || h.projectId === projectId) : []
}

export function harnessDraft(source?: HarnessInput | Harness, duplicate = false): HarnessInput {
  const { name, description, projectId, instructions, model, canEdit, checks, retries } = source ?? {
    name: '', description: '', projectId: null, instructions: '', model: null, canEdit: true, checks: '', retries: 3
  }
  return { name: duplicate ? name + ' copy' : name, description, projectId, instructions, model, canEdit, checks, retries }
}

export const draftChanged = (initial: HarnessInput, draft: HarnessInput) =>
  JSON.stringify(harnessDraft(initial)) !== JSON.stringify(harnessDraft(draft))

export const checkCount = (checks: string) => checks.split('\n').filter(line => line.trim()).length

export function checksLabel(checks: HarnessChecks | undefined) {
  return checks ? { running: 'Running checks', passed: 'Checks passed', failed: 'Checks failed' }[checks] : undefined
}
