import type { OpenBotAgent, OpenBotModel, OpenBotDelivery, OpenBotMessage, OpenBotRun, OpenBotRoutine, OpenBotState, OpenBotThread } from '@shared/contract'

export type ChatGroup = { day: string; progress: boolean; separator: boolean; messages: OpenBotMessage[] }
export function groupChat(messages: OpenBotMessage[]): ChatGroup[] {
  const groups: ChatGroup[] = []
  for (const message of messages) {
    const day = new Date(message.at).toLocaleDateString()
    const last = groups.at(-1)
    const separator = message.from === 'new-chat'
    const progress = !separator && message.progress && !message.run
    if (progress && last?.progress && last.day === day && last.messages[0]?.agentId === message.agentId) last.messages.push(message)
    else groups.push({ day, progress, separator, messages: [message] })
  }
  return groups
}

export function dayLabel(at: number, now: number) {
  const day = (time: number) => new Date(time).setHours(0, 0, 0, 0)
  // Rounded, as a day may have 23 or 25 hours.
  const days = Math.round((day(now) - day(at)) / 86_400_000)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : new Date(at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined })
}

export type PendingMessage = {
  id: number; text: string; at: number; known: string[]; sending: boolean
  deliveryId?: string | null; delivery?: OpenBotDelivery; expired?: boolean; lastAnswer?: number; pollError?: string
}
export function pendingInChat(pending: PendingMessage, messages: OpenBotMessage[]) {
  if (pending.sending || pending.deliveryId === undefined) return false
  if (pending.deliveryId !== null) return messages.some(message => message.deliveryId === pending.deliveryId)
  return messages.some(message => message.from === 'user' && !message.by &&
    message.at >= pending.at && !pending.known.includes(message.id))
}

export function runLabel(run: OpenBotRun, now: number) {
  const seconds = Math.max(0, Math.floor(((run.endedAt ?? now) - run.startedAt) / 1000))
  const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  switch (run.status) {
    case 'running': return 'Running for ' + clock
    case 'succeeded': return 'Succeeded in ' + (seconds >= 60 ? Math.floor(seconds / 60) + ' min' : seconds + ' s')
    case 'failed': return 'Failed'
    case 'needs-attention': return 'Needs attention'
    case 'queued': return 'Queued'
    case 'interrupted': return 'Interrupted'
    case 'cancelled': return 'Cancelled'
  }
}

export function canRunRoutine(routine: OpenBotRoutine, reachable: boolean) {
  return reachable && !['queued', 'running', 'needs-attention'].includes(routine.lastRun?.status ?? '')
}

export function deliveryLabel(pending: PendingMessage) {
  if (pending.sending) return 'Sending…'
  switch (pending.delivery?.status) {
    case 'queued': return 'Waits for it to finish'
    case 'failed': return pending.delivery.error ? 'Failed: ' + pending.delivery.error : 'Failed'
    case 'stopped': return 'Not sent: it was stopped in OpenBot'
    default: return 'Sent'
  }
}

export function guideMode(status: OpenBotState['status'] | undefined, reachable: boolean) {
  if (reachable) return 'ready'
  if (status === 'running') return 'permissions'
  if (status === 'closed') return 'open'
  return 'unavailable'
}

export function modelGroups(models: OpenBotModel[], agent: OpenBotAgent) {
  const groups = new Map<string, string[]>([[agent.provider, agent.model ? [agent.model] : []]])
  for (const { provider, model } of models) {
    const list = groups.get(provider) ?? []
    if (!list.includes(model)) list.push(model)
    groups.set(provider, list)
  }
  return groups
}

export function newChatReason(agent: OpenBotAgent, pending: PendingMessage[], queued = false) {
  if (agent.state === 'working') return 'Wait for the agent to finish'
  if (agent.state === 'needs-input') return 'Answer the agent first'
  if (queued || pending.some(item => item.sending || !['done', 'failed', 'stopped'].includes(item.delivery?.status ?? ''))) return 'Wait for queued messages'
  return ''
}

export const threadLabels: Record<OpenBotThread['state'], string> = { working: 'Working', done: 'Done', failed: 'Failed', stopped: 'Stopped', idle: 'Idle' }

export function roomRowId(kind: 'channel' | 'thread', id: string) {
  return 'openbot-' + kind + ':' + id
}

export function roomAge(at: number, now: number) {
  if (!at) return 'No messages yet'
  const minutes = Math.max(0, Math.floor((now - at) / 60000))
  return minutes < 1 ? 'Just now' : minutes < 60 ? minutes + ' min ago' : minutes < 1440 ? Math.floor(minutes / 60) + ' h ago' : Math.floor(minutes / 1440) + ' d ago'
}
