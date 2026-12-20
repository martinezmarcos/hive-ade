import { create } from 'zustand'
export { locateComment } from '@shared/review'

export function defaultReviewTarget(choices: { id: string; disabled: boolean }[], last: string | null | undefined) {
  return choices.find(c => c.id === last && !c.disabled)?.id ?? choices.find(c => !c.disabled)?.id ?? ''
}

type Delivery = { terminalId: string; submitted: boolean; commentIds: string[] }
export const useReviewDelivery = create<{
  byWorktree: Record<string, Delivery>
  receive: (worktree: string, result: Delivery) => void
  clear: (worktree: string) => void
}>(set => ({
  byWorktree: {},
  receive: (worktree, result) => {
    set(s => ({ byWorktree: { ...s.byWorktree, [worktree]: result } }))
    if (result.submitted) setTimeout(() => {
      if (useReviewDelivery.getState().byWorktree[worktree] === result) useReviewDelivery.getState().clear(worktree)
    }, 5000)
  },
  clear: worktree => set(s => {
    const byWorktree = { ...s.byWorktree }
    delete byWorktree[worktree]
    return { byWorktree }
  })
}))
