import type { AgentState, BoardColumn, Card, CardOverlap, PullRequest } from './models'

export const MAX_CARD_TITLE = 200
export const MAX_CARD_NOTES = 20_000

/** Before `beforeId` when that card is in the column, and else at its end. The order of the list is the order on the board. */
export function moveCard<T extends Pick<Card, 'id' | 'column'>>(cards: T[], id: string, column: BoardColumn, beforeId: string | null): T[] {
  const card = cards.find((c) => c.id === id)
  if (!card || beforeId === id) return cards
  const rest = cards.filter((c) => c !== card)
  const at = rest.findIndex((c) => c.id === beforeId && c.column === column)
  return rest.toSpliced(at < 0 ? rest.length : at, 0, card.column === column ? card : { ...card, column })
}

export const firstIn = (cards: Pick<Card, 'id' | 'column'>[], column: BoardColumn): string | null => cards.find((c) => c.column === column)?.id ?? null

/** Where a card goes when its agent enters a state. Null leaves it. What the user called done stays there. */
export function columnAfter(column: BoardColumn, state: AgentState): BoardColumn | null {
  if (state === 'working') return column === 'todo' || column === 'review' ? 'doing' : null
  return state === 'done' && column === 'doing' ? 'review' : null
}

/** The newest pull request of the branch, without those of an older branch that had the same name. */
export const cardPull = (card: Pick<Card, 'projectId' | 'startedAt'>, branch: string | null, pulls: PullRequest[]): PullRequest | undefined =>
  branch === null || card.startedAt === null
    ? undefined
    : pulls.filter((p) => p.projectId === card.projectId && p.branch === branch && p.updatedAt >= card.startedAt!).sort((a, b) => b.number - a.number)[0]

/** Its work is somewhere and not merged yet, so it can still get in the way of another. */
export const isOpenWork = (card: Pick<Card, 'column' | 'worktreeId'>): boolean => (card.column === 'doing' || card.column === 'review') && card.worktreeId !== null

/** `touched` has the files of each worktree. Two cards in the same one see each other's work, so they do not count. */
export function cardOverlaps(cards: Pick<Card, 'id' | 'column' | 'projectId' | 'worktreeId'>[], touched: ReadonlyMap<string, ReadonlySet<string>>): CardOverlap[] {
  const open = cards.filter(isOpenWork)
  return open.flatMap((card, i) => open.slice(i + 1).flatMap((other) => {
    if (other.projectId !== card.projectId || other.worktreeId === card.worktreeId) return []
    const theirs = touched.get(other.worktreeId!)
    const files = [...(touched.get(card.worktreeId!) ?? [])].filter((path) => theirs?.has(path)).sort()
    return files.length ? [{ cardIds: [card.id, other.id] as [string, string], files }] : []
  }))
}

/** The first message for its agent. With an item, it goes under this. */
export const cardLead = ({ title, notes, item }: Pick<Card, 'title' | 'notes' | 'item'>, again: boolean): string =>
  [
    item ? 'Work on this task.' : null,
    item?.title === title ? null : title.trim(),
    notes.trim(),
    again ? 'Somebody began this before, in this same folder. Look at what is already changed and go on from there.' : null
  ].filter(Boolean).join('\n\n')
