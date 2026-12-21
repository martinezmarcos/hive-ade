import type { GitStatus, MergeMethod, PullDetail, PullRequest } from '@shared/contract'

export function branchPull(pulls: PullRequest[], project: string, branch: string | null) {
  return pulls.find(p => p.projectId === project && p.branch === branch && (p.state === 'open' || p.state === 'draft'))
}

export function pullButton(pull: PullRequest | undefined) {
  return pull ? '#' + pull.number + ' · ' + pull.state + ' · ' + (pull.checks ? 'Checks ' + pull.checks : 'No checks') : 'Create pull request'
}

export const methodLabel: Record<MergeMethod, string> = {
  merge: 'Merge commit', squash: 'Squash and merge', rebase: 'Rebase and merge'
}

export function mergeReason(detail: PullDetail, method: MergeMethod | undefined) {
  if (detail.pull.state === 'draft') return 'This pull request is a draft.'
  if (detail.pull.state !== 'open') return 'This pull request is ' + detail.pull.state + '.'
  switch (detail.merge) {
    case 'conflicts': return 'Resolve merge conflicts first.'
    case 'blocked':
      if (detail.pull.review === 'changes-requested') return 'Requested changes must be resolved.'
      if (detail.pull.review === 'required') return 'Approval is required.'
      if (detail.pull.checks === 'failing') return 'Required checks or other repository rules are not met.'
      if (detail.pull.checks === 'running') return 'Waiting for checks or other repository requirements.'
      return 'Repository requirements are not met (such as required reviews or checks).'
    case 'behind': return 'Update the branch with the base first.'
    case 'unknown': return 'GitHub is determining whether this can merge.'
  }
  if (!method || !detail.methods.includes(method)) return 'No merge method is available.'
  return ''
}

export function needsPullPolling(detail: PullDetail) {
  return detail.merge === 'unknown' || detail.checks.some(check => check.state === 'running') || detail.pull.checks === 'running'
}

export function uncommittedCount(status: GitStatus) {
  return new Set([...status.staged, ...status.unstaged].map(change => change.path)).size
}

export function mergeQuestion(detail: PullDetail, method: MergeMethod) {
  return '#' + detail.pull.number + ' · ' + detail.pull.title + '\n' +
    methodLabel[method] + ' into ' + detail.base + '.' +
    (detail.checks.some(c => c.state === 'failing') || detail.pull.checks === 'failing'
      ? '\nSome checks are failing, but GitHub allows this merge.' : '')
}
