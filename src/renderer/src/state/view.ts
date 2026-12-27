import { create } from 'zustand'

/** What the main area shows. `work` is the tabs of the selected worktree. */
export type View = 'work' | 'inbox' | 'board' | 'automations' | 'harnesses' | 'accounts' | 'stats' | 'flow' | 'settings'
export const useView = create<{ view: View }>(() => ({ view: 'work' }))
export const view = () => useView.getState().view
export const showView = (next: View) => {
  if (view() !== next) useView.setState({ view: next })
}
