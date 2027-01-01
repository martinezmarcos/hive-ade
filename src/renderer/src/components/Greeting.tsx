import { useLayoutEffect, useRef } from 'react'
import { updateUi, useData } from '../state/data'
import { focusPane, selected } from '../state/projects'

const YEAR = 2027

/** Greets everyone once for the new year: whoever updates, and whoever opens Hive for the first time. */
export function Greeting() {
  return useData((s) => s.ui?.greetingSeen !== YEAR) && <Card />
}
function Card() {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      dialog.close()
      // Panes take no focus under a dialog, and this one is open before they appear.
      const worktree = selected()
      if (worktree) focusPane(worktree.id)
    }
  }, [])
  const close = () => updateUi({ greetingSeen: YEAR })
  return (
    <dialog ref={ref} className="greeting" aria-labelledby="greeting-title" aria-describedby="greeting-text" onCancel={(e) => { e.preventDefault(); close() }}>
      {/* In the line of the wordmark, one digit after another. */}
      <svg aria-hidden="true" viewBox="1.5 1.5 54.6 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path pathLength="1" d="M3 7.6a4.6 4.6 0 0 1 9.2 0c0 2.5-1.5 4.2-3.3 6.1L3 20h9.6" />
        <path pathLength="1" d="M21.8 3a4.8 4.8 0 0 1 4.8 4.8v7.4a4.8 4.8 0 0 1-9.6 0V7.8A4.8 4.8 0 0 1 21.8 3Z" />
        <path pathLength="1" d="M31 7.6a4.6 4.6 0 0 1 9.2 0c0 2.5-1.5 4.2-3.3 6.1L31 20h9.6" />
        <path pathLength="1" d="M45 3h9.6L48.4 20" />
      </svg>
      <h2 id="greeting-title">Happy New Year</h2>
      <p id="greeting-text">Welcome to 2027, and thank you for using Hive. We hope it helps you build something great this year.</p>
      <button type="button" className="primary" autoFocus onClick={close}>Let’s go</button>
    </dialog>
  )
}
