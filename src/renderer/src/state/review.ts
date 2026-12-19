import { create } from 'zustand'
import type { ReviewComment } from '@shared/contract'

/** Prefer the original location, then the nearest identical sequence of whole lines. */
export function locateComment(comment: ReviewComment, text: string): { startLine: number; endLine: number } | null {
  const lines = text.split(/\r?\n/)
  const quote = comment.quote.split(/\r?\n/)
  let nearest = -1
  for (let i = 0; i <= lines.length - quote.length; i++) {
    if (lines[i] !== quote[0] || !quote.every((line, j) => lines[i + j] === line)) continue
    if (nearest < 0 || Math.abs(i + 1 - comment.startLine) < Math.abs(nearest + 1 - comment.startLine)) nearest = i
  }
  return nearest < 0 ? null : { startLine: nearest + 1, endLine: nearest + quote.length }
}

type Delivery = { terminalId: string; submitted: boolean; commentIds: string[] }
export const useReviewDelivery = create<{
  byWorktree: Record<string, Delivery>
  receive: (worktree: string, result: Delivery) => void
  clear: (worktree: string) => void
}>(set => ({
  byWorktree: {},
  receive: (worktree, result) => set(s => ({ byWorktree: { ...s.byWorktree, [worktree]: result } })),
  clear: worktree => set(s => {
    const byWorktree = { ...s.byWorktree }
    delete byWorktree[worktree]
    return { byWorktree }
  })
}))
