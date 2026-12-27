import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { BOARD_COLUMNS, type BoardColumn } from '@shared/contract'
import { dropBefore, type Move } from '../state/boardRules'
import { still } from './glide'

/** A press that moves less than this is a click. */
const THRESHOLD = 5
/** How close to an edge the list begins to scroll, and how fast at most, in px and px per frame. */
const EDGE = 44
const SPEED = 14

/** Between -1 and 1: how hard a point near one end of a range pulls towards it. */
const pull = (at: number, from: number, to: number) =>
  at < from + EDGE ? -Math.min(1, (from + EDGE - at) / EDGE) : at > to - EDGE ? Math.min(1, (at - to + EDGE) / EDGE) : 0

/**
 * Drags cards between the columns inside `root`. The card itself stays in the list, where it would land, and
 * a copy follows the pointer. The browser's own drag cannot scroll the lists, nor show where the card lands.
 *
 * Columns have `data-column` and a `.scroll-viewport`, and cards have `data-card`.
 */
export function useCardDrag(root: RefObject<HTMLElement | null>, drop: (move: Move) => void) {
  const [drag, setDrag] = useState<Move | null>(null)
  const stop = useRef<(() => void) | null>(null)
  const onDrop = useRef(drop)
  onDrop.current = drop
  useEffect(() => () => stop.current?.(), [])

  function press(e: ReactPointerEvent<HTMLElement>, id: string) {
    // A finger scrolls. The menu of the card moves it as well.
    if (e.button !== 0 || e.ctrlKey || e.pointerType === 'touch' || stop.current) return
    if ((e.target as HTMLElement).closest('button:not(.board-open)')) return
    const board = root.current!
    const source = e.currentTarget
    const start = { x: e.clientX, y: e.clientY }
    let at = start
    let ghost: HTMLElement | null = null
    let grab = { x: 0, y: 0 }
    let zoom = 1
    let frame = 0
    let target: Move | null = null
    let origin: Move | null = null

    const cardIn = () => board.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)
    const transformAt = (x: number, y: number) => `translate(${x / zoom}px, ${y / zoom}px)`

    function lift() {
      const box = source.getBoundingClientRect()
      zoom = source.currentCSSZoom || 1
      grab = { x: start.x - box.left, y: start.y - box.top }
      ghost = source.cloneNode(true) as HTMLElement
      for (const name of ['data-card', 'data-glide']) ghost.removeAttribute(name)
      ghost.inert = true
      ghost.classList.add('ghost')
      ghost.style.width = source.offsetWidth + 'px'
      board.append(ghost)
      board.classList.add('moving')
      const column = source.closest<HTMLElement>('[data-column]')!.dataset.column as BoardColumn
      const next = source.nextElementSibling as HTMLElement | null
      target = origin = { id, column, beforeId: next?.dataset.card ?? null }
      setDrag(target)
      frame = requestAnimationFrame(follow)
    }

    function follow() {
      frame = requestAnimationFrame(follow)
      ghost!.style.transform = transformAt(at.x - grab.x, at.y - grab.y)
      const wide = board.querySelector<HTMLElement>('.board-columns')!
      const frameBox = wide.getBoundingClientRect()
      wide.scrollLeft += pull(at.x, frameBox.left, frameBox.right) * SPEED
      let nearest: { list: HTMLElement; column: BoardColumn; away: number } | null = null
      for (const list of board.querySelectorAll<HTMLElement>('[data-column]')) {
        const box = list.getBoundingClientRect()
        const away = Math.max(box.left - at.x, at.x - box.right, 0)
        if (!nearest || away < nearest.away) nearest = { list, away, column: list.dataset.column as BoardColumn }
      }
      if (!nearest) return
      const view = nearest.list.querySelector<HTMLElement>('.scroll-viewport')!
      const box = view.getBoundingClientRect()
      view.scrollTop += pull(at.y, box.top, box.bottom) * SPEED
      // By where cards are laid out and not where they are painted: they may be sliding.
      const y = (at.y - box.top) / zoom + view.scrollTop
      const others = [...view.querySelectorAll<HTMLElement>('[data-card]')].filter(card => card.dataset.card !== id)
        .map(card => ({ id: card.dataset.card!, middle: card.offsetTop + card.offsetHeight / 2 }))
      const beforeId = dropBefore(others, y)
      if (nearest.column === target!.column && beforeId === target!.beforeId) return
      target = { id, column: nearest.column, beforeId }
      setDrag(target)
    }

    function move(e: PointerEvent) {
      if (e.pointerId !== pointer) return
      at = { x: e.clientX, y: e.clientY }
      if (!ghost && Math.hypot(at.x - start.x, at.y - start.y) >= THRESHOLD) {
        if (source.isConnected) lift()
        else finish(false)
      }
    }
    function up(e: PointerEvent) {
      if (e.pointerId === pointer) finish(true)
    }
    function key(e: KeyboardEvent) {
      if (!ghost) return
      // Nothing else happens while a card is in the air.
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.key === 'Escape') finish(false)
    }
    const cancel = () => finish(false)

    function finish(done: boolean) {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
      stop.current = null
      const flying = ghost
      if (!flying) return
      board.classList.remove('moving')
      // The release is also a click, on whatever is under the pointer.
      const swallow = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation() }
      window.addEventListener('click', swallow, true)
      setTimeout(() => window.removeEventListener('click', swallow, true))
      if (done) onDrop.current(target!)
      else setDrag((target = origin))
      const land = () => {
        flying.remove()
        setDrag(current => (current === target ? null : current))
      }
      // After the list has the card in its place.
      requestAnimationFrame(() => {
        const box = cardIn()?.getBoundingClientRect()
        if (!box || !flying.isConnected || still()) return land()
        const landing = flying.animate([{ transform: transformAt(box.left, box.top) }], { duration: 170, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'forwards' })
        landing.onfinish = landing.oncancel = land
      })
    }

    const pointer = e.pointerId
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', key, true)
    stop.current = () => { finish(false); ghost?.remove() }
  }

  return { drag, press }
}

export const nextColumn = (column: BoardColumn, step: -1 | 1): BoardColumn | undefined => BOARD_COLUMNS[BOARD_COLUMNS.indexOf(column) + step]
