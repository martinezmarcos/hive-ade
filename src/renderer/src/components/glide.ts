import { useLayoutEffect, useRef, type RefObject } from 'react'

/** The same pace and curve as `--t` and `--ease` in styles.css, so everything moves as one. */
const TIMING = { duration: 440, easing: 'cubic-bezier(0.45, 0, 0.15, 1)' }
const MANY = 600
const still = () =>
  document.querySelector<HTMLElement>('.app')?.dataset.reduced === 'true' ||
  matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Softens changes in a list. Inside `container`:
 * - `data-glide="key"` slides to its new place, and fades in there when it is new.
 * - `data-grow="key"` eases to its new height, so what is below follows.
 * A new `scope` is another list, which just shows.
 */
export function useGlide(container: RefObject<HTMLElement | null>, scope: string) {
  const last = useRef({ scope: '', places: new Map<string, [number, number]>(), heights: new Map<string, number>() })
  const growing = useRef(new Map<HTMLElement, Animation>())
  useLayoutEffect(() => {
    const root = container.current
    if (!root) return
    const blocks = [...root.querySelectorAll<HTMLElement>('[data-grow]')]
    const items = [...root.querySelectorAll<HTMLElement>('[data-glide]')]
    // Read where a running change is now, then drop it to learn the real height.
    const now = new Map(blocks.map((el) => [el, growing.current.has(el) ? el.offsetHeight : null]))
    for (const animation of growing.current.values()) animation.cancel()
    growing.current.clear()

    const before = last.current
    const places = new Map<string, [number, number]>()
    const heights = new Map<string, number>()
    for (const el of blocks) heights.set(el.dataset.grow!, el.offsetHeight)
    if (items.length <= MANY) {
      for (const el of items) {
        const origin = el.parentElement!.closest<HTMLElement>('[data-grow]') ?? root
        let x = 0,
          y = 0
        for (let at: HTMLElement | null = el; at && at !== origin && origin.contains(at); at = at.offsetParent as HTMLElement | null) {
          x += at.offsetLeft
          y += at.offsetTop
        }
        places.set(el.dataset.glide!, [x, y])
      }
    }
    last.current = { scope, places, heights }
    if (before.scope !== scope || still()) return

    for (const el of blocks) {
      const to = heights.get(el.dataset.grow!)!
      const from = now.get(el) ?? before.heights.get(el.dataset.grow!) ?? (before.heights.size ? 0 : to)
      if (from === to) continue
      const animation = el.animate(
        [
          { height: from + 'px', overflow: 'clip' },
          { height: to + 'px', overflow: 'clip' }
        ],
        TIMING
      )
      growing.current.set(el, animation)
      animation.onfinish = () => {
        if (growing.current.get(el) === animation) growing.current.delete(el)
      }
    }
    for (const el of items) {
      const to = places.get(el.dataset.glide!)
      const from = before.places.get(el.dataset.glide!)
      if (!to) continue
      if (!from) el.animate([{ opacity: 0 }, {}], TIMING)
      else if (from[0] !== to[0] || from[1] !== to[1])
        // Added on top of a slide still under way, so a second change never makes it jump.
        el.animate([{ transform: `translate(${from[0] - to[0]}px, ${from[1] - to[1]}px)` }, { transform: 'none' }], {
          ...TIMING,
          composite: 'add'
        })
    }
  })
}
