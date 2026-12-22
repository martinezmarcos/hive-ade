import type { OpenBotMessage, OpenBotState } from '@shared/contract'

export type ChatGroup = { day: string; progress: boolean; messages: OpenBotMessage[] }
export function groupChat(messages: OpenBotMessage[]): ChatGroup[] {
  const groups: ChatGroup[] = []
  for (const message of messages) {
    const day = new Date(message.at).toLocaleDateString()
    const last = groups.at(-1)
    if (message.progress && last?.progress && last.day === day) last.messages.push(message)
    else groups.push({ day, progress: message.progress, messages: [message] })
  }
  return groups
}

export function dayLabel(at: number, now: number) {
  const day = (time: number) => new Date(time).setHours(0, 0, 0, 0)
  // Rounded, as a day may have 23 or 25 hours.
  const days = Math.round((day(now) - day(at)) / 86_400_000)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : new Date(at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined })
}

export type PendingMessage = { text: string; at: number; known: string[]; sending: boolean }
/** OpenBot may keep the text a bit different, so what tells is a new message of the user since it was sent. */
export function pendingInChat(pending: PendingMessage, messages: OpenBotMessage[]) {
  return messages.some(message => message.from === 'user' && !message.by &&
    message.at >= pending.at && !pending.known.includes(message.id))
}

export function guideMode(status: OpenBotState['status'] | undefined, reachable: boolean) {
  if (reachable) return 'ready'
  if (status === 'running') return 'permissions'
  if (status === 'closed') return 'open'
  return 'unavailable'
}
