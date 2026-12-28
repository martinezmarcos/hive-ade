import { create } from 'zustand'
import { isOpenWork, type Card, type CardInput, type CardOverlap, type InboxItem } from '@shared/contract'
import { hive } from '../api'
import { withMoves, type Move } from './boardRules'
import { data, report } from './data'
import { projectFor } from './inbox'
import { adoptTerminal, loadLayout, openContent } from './layout'
import { select, showSession } from './projects'
import { watchSnapshot, type LoadFailure } from './snapshot'

type BoardState = {
  /** As Hive last said. `cards` has the moves on their way on top. */
  saved: Card[]
  moves: Move[]
  cards: Card[]
  overlaps: CardOverlap[]
  /** Ids of the cards whose agent is about to open. */
  starting: string[]
  loaded: boolean
  failure: LoadFailure | null
  /** Kept while Hive is open, so going to an agent and back finds the board as it was. */
  projectId: string | null
  query: string
}
export const useBoard = create<BoardState>(() => ({ saved: [], moves: [], cards: [], overlaps: [], starting: [], loaded: false, failure: null, projectId: null, query: '' }))

export function connectBoard() {
  return watchSnapshot<Card[]>(
    listener => hive.on('board.changed', listener),
    () => hive.board.list(),
    saved => {
      useBoard.setState(s => ({ saved, cards: withMoves(saved, s.moves), loaded: true, failure: null }))
      // Its agent opens in the main process, so a worktree already on screen has to be told.
      for (const card of saved) if (card.worktreeId && card.terminalId) adoptTerminal(card.worktreeId, card.terminalId)
    },
    failure => useBoard.setState({ failure })
  )
}

const COMPARE_EVERY_MS = 10_000
/** While the board is on screen: agents write at any moment, and no event tells of a worktree nobody looks at. */
export function watchOverlaps() {
  let over = false
  let asked = 0
  const compare = async () => {
    if (document.hidden) return
    const turn = ++asked
    try {
      const overlaps = await hive.board.overlaps()
      if (!over && turn === asked && JSON.stringify(overlaps) !== JSON.stringify(useBoard.getState().overlaps)) useBoard.setState({ overlaps })
    } catch (error) {
      // The board works without it, and it is asked again soon.
      console.error('[hive] could not compare the cards', error)
    }
  }
  const places = (cards: Card[]) => cards.filter(isOpenWork).map(c => `${c.id}:${c.worktreeId}`).sort().join()
  const off = useBoard.subscribe((now, before) => { if (now.saved !== before.saved && places(now.saved) !== places(before.saved)) void compare() })
  const timer = setInterval(() => void compare(), COMPARE_EVERY_MS)
  const shown = () => void compare()
  document.addEventListener('visibilitychange', shown)
  void compare()
  return () => { over = true; off(); clearInterval(timer); document.removeEventListener('visibilitychange', shown) }
}

export async function placeCard(move: Move) {
  const settle = (change: (moves: Move[]) => Move[]) => useBoard.setState(s => {
    const moves = change(s.moves)
    return { moves, cards: withMoves(s.saved, moves) }
  })
  settle(moves => [...moves, move])
  try {
    await hive.board.move(move.id, move.column, move.beforeId)
  } catch (error) {
    report(error)
  }
  settle(moves => moves.filter(m => m !== move))
}

export async function startCard(id: string) {
  if (useBoard.getState().starting.includes(id)) return
  useBoard.setState(s => ({ starting: [...s.starting, id] }))
  try {
    await hive.board.start(id)
  } catch (error) {
    report(error)
  }
  useBoard.setState(s => ({ starting: s.starting.filter(other => other !== id) }))
}

export async function openCardAgent({ worktreeId, terminalId }: Card) {
  if (!worktreeId || !terminalId) return
  await loadLayout(worktreeId)
  adoptTerminal(worktreeId, terminalId)
  await showSession(worktreeId, terminalId)
}
export async function reviewCard(worktreeId: string) {
  select(worktreeId)
  await openContent(worktreeId, { kind: 'review' }, { keep: true })
}

/** In the project on the board, else in the one in use, with the usual agent. */
export function newCard(projectId: string | null = useBoard.getState().projectId): CardInput {
  const { projects, ui, agents, settings } = data()
  const project = projects.find(p => p.id === projectId) ?? projects.find(p => p.worktrees.some(w => w.id === ui?.activeWorktreeId)) ?? projects[0]
  const usable = agents.filter(a => a.binaryPath && settings.agents[a.id].enabled)
  return {
    title: '', notes: '', item: null, harnessId: null,
    projectId: project?.id ?? '', place: project?.isGitRepo ? 'new-worktree' : 'checkout',
    agentId: (usable.find(a => a.id === settings.agents.default) ?? usable[0])?.id ?? 'claude'
  }
}
export function cardFromItem(item: InboxItem): CardInput {
  const { id, provider, key, title, url } = item
  return { ...newCard(projectFor(item)?.id ?? null), title: title.slice(0, 200), item: { id, provider, key, title, url } }
}
