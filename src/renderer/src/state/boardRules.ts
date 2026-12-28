import { isOpenWork, moveCard, type BoardColumn, type Card, type CardInput, type CardOverlap, type Harness, type TerminalInfo } from '@shared/contract'

export const COLUMN_NAMES: Record<BoardColumn, string> = { todo: 'To do', doing: 'In progress', review: 'Review', done: 'Done' }

export type Move = { id: string; column: BoardColumn; beforeId: string | null }

/** Moves show at once. Until Hive has answered, they are put on top of whatever it says meanwhile. */
export const withMoves = (cards: Card[], moves: Move[]) => moves.reduce((all, m) => moveCard(all, m.id, m.column, m.beforeId), cards)

export const samePlaces = (a: Card[], b: Card[]) => a.length === b.length && a.every((c, i) => c.id === b[i]!.id && c.column === b[i]!.column)

export function shownCards(cards: Card[], projectId: string | null, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return cards.filter(c => {
    if (projectId && c.projectId !== projectId) return false
    const text = [c.title, c.notes, c.item?.key, c.branch].join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
}

export type CardTone = 'working' | 'needs-input' | 'done' | 'failed' | 'quiet'

/** What its agent is doing. Null when there is nothing to say: it never started, or the card is done and the agent gone. */
export function cardStatus(card: Card, terminal: TerminalInfo | undefined, starting: boolean): { tone: CardTone; label: string } | null {
  if (starting) return { tone: 'working', label: 'Starting' }
  if (card.startedAt === null) return null
  const state = terminal?.agent?.state
  if (!terminal || terminal.exitCode !== null || !state || state === 'exited') return card.column === 'done' ? null : { tone: 'quiet', label: 'Agent closed' }
  if (state === 'needs-input') return { tone: 'needs-input', label: 'Needs you' }
  if (terminal.checks === 'running') return { tone: 'working', label: 'Running checks' }
  if (state === 'working' || state === 'starting') return { tone: 'working', label: 'Working' }
  if (terminal.checks === 'failed') return { tone: 'failed', label: 'Checks failed' }
  return state === 'done' ? { tone: 'done', label: 'Finished' } : { tone: 'quiet', label: 'Idle' }
}

export type Shared = { card: Card; files: string[] }
/** The cards that changed the same files as this one. What Hive last said may be older than where the cards are now. */
export function sharedWith(card: Card, overlaps: CardOverlap[], cards: Card[]): Shared[] {
  if (!isOpenWork(card)) return []
  return overlaps.flatMap(({ cardIds, files }) => {
    if (!cardIds.includes(card.id)) return []
    const other = cards.find(c => c.id === cardIds[cardIds[0] === card.id ? 1 : 0])
    return other && isOpenWork(other) ? [{ card: other, files }] : []
  })
}
export function sharedLabel(shared: Shared[]) {
  const files = [...new Set(shared.flatMap(s => s.files))]
  const what = files.length === 1 ? files[0]!.split('/').at(-1)! : `${files.length} files`
  return `${what} also changed in ${shared.length === 1 ? shared[0]!.card.title : `${shared.length} cards`}`
}

/** Another agent can start: none of this card is open. */
export const canStart = (terminal: TerminalInfo | undefined) => !terminal || terminal.exitCode !== null

/** Agents and harnesses share one list, so a choice says which kind it is. */
export const workerOf = ({ agentId, harnessId }: Pick<CardInput, 'agentId' | 'harnessId'>) => harnessId ? 'harness:' + harnessId : 'agent:' + agentId
export function chooseWorker(value: string, bots: Pick<Harness, 'id' | 'agentId'>[]): Pick<CardInput, 'agentId' | 'harnessId'> {
  const id = value.slice(value.indexOf(':') + 1)
  return value.startsWith('harness:') ? { agentId: bots.find(b => b.id === id)?.agentId ?? 'claude', harnessId: id } : { agentId: id as CardInput['agentId'], harnessId: null }
}
/** A harness for one project does not go with the card to another. */
export const inProject = <T extends Pick<CardInput, 'projectId' | 'place' | 'harnessId'>>(card: T, project: { id: string; isGitRepo: boolean }, harnesses: Harness[]): T => ({
  ...card, projectId: project.id,
  place: project.isGitRepo ? card.place : 'checkout',
  harnessId: harnesses.some(h => h.id === card.harnessId && h.projectId !== null && h.projectId !== project.id) ? null : card.harnessId
})

export const cardInput = ({ title, notes, projectId, agentId, harnessId, place, item }: CardInput): CardInput => ({ title, notes, projectId, agentId, harnessId, place, item })

/** The card before which one goes when it takes a step up or down in its column. Undefined at the ends. */
export function stepBefore(column: Pick<Card, 'id'>[], id: string, step: -1 | 1): string | null | undefined {
  const at = column.findIndex(c => c.id === id)
  if (at < 0 || !column[at + step]) return undefined
  return step < 0 ? column[at - 1]!.id : column[at + 2]?.id ?? null
}

/**
 * Before which card a dragged one goes, from the middles of the others in its column, top to bottom.
 * The dragged one is not among them, or it would push its own place away.
 */
export const dropBefore = (cards: { id: string; middle: number }[], y: number): string | null => cards.find(c => y < c.middle)?.id ?? null
