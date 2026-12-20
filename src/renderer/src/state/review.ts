import { create } from 'zustand'
export { locateComment } from '@shared/review'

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
