import type { InboxItem, OpenBotAgent, OpenBotQuestion, OpenBotRequest, OpenBotState, Worktree } from '@shared/contract'

export type Answers = Record<string, string[]>
export function answersComplete(questions: OpenBotQuestion[], answers: Answers) {
  return questions.length > 0 && questions.every(question => {
    const values = answers[question.id] ?? []
    if (question.options === null) return values.length === 1 && !!values[0]?.trim()
    return values.length > 0 && (question.multiple || values.length === 1) &&
      new Set(values).size === values.length && values.every(value => question.options!.some(option => option.label === value))
  })
}

export const canAllow = (shownAt: number, now: number) => now - shownAt >= 600

export function inboxDraft(item: Pick<InboxItem, 'title' | 'url'>) {
  return item.title + '\n' + item.url
}

export function worktreeDraft(tree: Pick<Worktree, 'path' | 'branch'>) {
  return 'Folder: ' + tree.path + (tree.branch ? '\nBranch: ' + tree.branch : '')
}

export function approvalDetails(request: Extract<OpenBotRequest, { kind: 'approval' }>) {
  const rows: { label: string; value: string | string[] }[] = [
    { label: 'Working folder', value: request.cwd ?? '' },
    { label: 'Folder to change', value: request.folder ?? (request.about === 'file-change' ? 'OpenBot does not know' : '') },
    { label: 'Reason', value: request.reason ?? '' },
    { label: 'Read paths', value: request.read },
    { label: 'Write paths', value: request.write },
    { label: 'Network', value: request.network ? 'Requested' : '' }
  ]
  return rows.filter(row => row.value.length > 0)
}

type OpenBotStatus = OpenBotState['status'] | undefined
type MessageAgent = Pick<OpenBotAgent, 'name' | 'reachable' | 'state'>

export function openBotMessageNote(agent: MessageAgent, status: OpenBotStatus) {
  if (agent.reachable || agent.state === 'needs-input') return null
  if (status === 'closed') return 'Open OpenBot to message ' + agent.name + '.'
  return null
}

export function openBotMessageSetup(agent: MessageAgent, status: OpenBotStatus) {
  if (status !== 'running' || agent.reachable) return null
  return {
    title: 'Turn on messages for ' + agent.name,
    instructions: 'In OpenBot, open the settings of ' + agent.name + ', go to Permissions, and turn on Local scripts.',
    warning: 'Any program on this computer can then message it too, and answer its approvals.',
    followup: 'The message box appears here right after.'
  }
}

export function openBotButtonLabel(status: OpenBotStatus) {
  return status === 'running' ? 'Show OpenBot' : 'Open OpenBot'
}

export function openBotMainAction(agent: Pick<OpenBotAgent, 'reachable' | 'state' | 'requests'>, status: OpenBotStatus) {
  if (agent.state === 'needs-input' && !(status === 'running' && !agent.reachable) &&
      (!agent.reachable || !agent.requests.length || agent.requests.some(request => request.kind === 'elsewhere'))) return null
  return { label: openBotButtonLabel(status), primary: status === 'closed' && !agent.reachable }
}

export function openBotQuestionNote(agent: MessageAgent, status: OpenBotStatus) {
  if (agent.reachable) return null
  if (status === 'closed') return 'Open OpenBot to answer ' + agent.name + '.'
  if (status === 'running') return 'To answer here, turn on Local scripts for this agent in OpenBot, under Permissions. Any program on this computer can then message it too.'
  return null
}

export function openBotSendNote(status: OpenBotStatus, reachableCount: number) {
  if (reachableCount > 0) return null
  if (status === 'closed') return 'Open OpenBot to message your agents.'
  if (status === 'running') return 'To message agents from Hive, open their settings in OpenBot and turn on Local scripts under Permissions. Any program on this computer can then message them too, and answer their approvals.'
  return 'No OpenBot agents are available.'
}
