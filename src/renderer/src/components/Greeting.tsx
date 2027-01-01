import { useLayoutEffect, useRef } from 'react'
import { updateUi, useData } from '../state/data'
import { focusPane, selected } from '../state/projects'

/** Another name shows a greeting again to everyone. 0.1.53 kept `greetingSeen`, for one without the bee. */
const GREETING = '2027-bee'

/** Greets everyone once for the new year: whoever updates, and whoever opens Hive for the first time. */
export function Greeting() {
  return useData((s) => s.ui?.greeting !== GREETING) && <Card />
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
  const close = () => updateUi({ greeting: GREETING })
  return (
    <dialog ref={ref} className="greeting" aria-labelledby="greeting-title" aria-describedby="greeting-text" onCancel={(e) => { e.preventDefault(); close() }}>
      <Comb />
      <h2 id="greeting-title">Happy New Year</h2>
      <p id="greeting-text">Welcome to 2027, and thank you for using Hive. We hope it helps you build something great this year.</p>
      <button type="button" className="primary" autoFocus onClick={close}>Let’s go</button>
    </dialog>
  )
}

/** A rounded cell, around 0. They are 62 apart, and the rows 54. */
const CELL = 'M-4.6 -30.4Q0.0 -33.0 4.6 -30.4L24.0 -19.1Q28.6 -16.5 28.6 -11.2L28.6 11.2Q28.6 16.5 24.0 19.1L4.6 30.4Q0.0 33.0 -4.6 30.4L-24.0 19.1Q-28.6 16.5 -28.6 11.2L-28.6 -11.2Q-28.6 -16.5 -24.0 -19.1Z'
/** In the line of the wordmark, around 0. */
const DIGITS = [
  { x: 97, d: 'M-4.6-3.9a4.6 4.6 0 0 1 9.2 0c0 2.5-1.5 4.2-3.3 6.1L-4.6 8.5H5' },
  { x: 159, d: 'M0-8.5a4.8 4.8 0 0 1 4.8 4.8v7.4a4.8 4.8 0 0 1-9.6 0v-7.4A4.8 4.8 0 0 1 0-8.5Z' },
  { x: 221, d: 'M-4.6-3.9a4.6 4.6 0 0 1 9.2 0c0 2.5-1.5 4.2-3.3 6.1L-4.6 8.5H5' },
  { x: 283, d: 'M-4.8-8.5h9.6L-1.4 8.5' }
]
/** The cells around, which fade out. */
const AROUND = [[4, 50], [66, 50], [128, 50], [190, 50], [252, 50], [314, 50], [376, 50], [35, 104], [345, 104], [4, 158], [66, 158], [128, 158], [190, 158], [252, 158], [314, 158], [376, 158]]
/** The way of the bee, over the top of each cell. The styles know how far along it each one is. */
const WAY = 'M-30 40C10 0 70 10 97 62C104 30 146 24 159 62C166 30 208 24 221 62C228 30 270 24 283 62C296 20 340 14 340 42C340 66 304 62 312 36C320 8 370 4 420 -20'

/** A bee fills the cells of the year with honey, one by one. Without motion it rests on the last one. */
function Comb() {
  return (
    <svg className="comb" aria-hidden="true" viewBox="0 0 380 178" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <clipPath id="comb-cell"><path d={CELL} /></clipPath>
        <linearGradient id="comb-honey" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd66b" />
          <stop offset="1" stopColor="#f29a16" />
        </linearGradient>
        <mask id="comb-flown" maskUnits="userSpaceOnUse" x="-40" y="-30" width="470" height="210">
          <path className="comb-flown" pathLength="100" d={WAY} stroke="#fff" strokeWidth="6" strokeLinecap="butt" />
        </mask>
      </defs>
      <g className="comb-around">
        {AROUND.map(([x, y]) => <path key={x + ' ' + y} d={CELL} transform={`translate(${x} ${y})`} />)}
      </g>
      {DIGITS.map(({ x, d }) => (
        <g key={x} className="comb-cell" transform={`translate(${x} 104)`}>
          <path className="comb-wall" d={CELL} />
          <g clipPath="url(#comb-cell)">
            <g className="comb-honey">
              <path d="M-100-34q11-6 22 0t22 0 22 0 22 0 22 0 22 0 22 0 22 0V40H-100Z" fill="url(#comb-honey)" />
            </g>
          </g>
          <path className="comb-digit" d={d} transform="scale(1.5)" />
        </g>
      ))}
      <path className="comb-way" d={WAY} mask="url(#comb-flown)" />
      <g className="comb-bee">
        <g className="comb-hover">
          <g className="comb-wings">
            <ellipse cx="-4.5" cy="-11" rx="4.6" ry="8" transform="rotate(-28 -4.5 -11)" />
            <ellipse cx="2.5" cy="-11.5" rx="4.2" ry="7.6" transform="rotate(12 2.5 -11.5)" />
          </g>
          <path className="comb-dark" d="M-11 1l-4.5 1.2L-11 3.6Z" />
          <ellipse cx="-1.5" cy="1" rx="11" ry="7.6" fill="url(#comb-honey)" />
          <path className="comb-stripe" d="M-7.4-4.4q-1.6 5.4 0 10.8M-1.9-6.2q-1.6 7.2 0 14.4" />
          <circle className="comb-dark" cx="8.6" cy="0" r="5.2" />
          <circle cx="10.4" cy="-1" r="1.3" fill="#fff" />
          <path className="comb-feelers" d="M8.6-4.6q.6-4 3.6-5M11-4.2q1.6-2.6 4.4-2.6" />
        </g>
      </g>
    </svg>
  )
}
