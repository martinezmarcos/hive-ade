import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** The same pace and curve as `--t` and `--ease` in styles.css, so everything moves as one. */
const TIMING = { duration: 240, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
const MANY = 600
export const still = () =>
  document.hidden ||
  document.querySelector<HTMLElement>('.app')?.dataset.reduced === 'true' ||
  matchMedia('(prefers-reduced-motion: reduce)').matches

/** Where each item is inside the list. Nothing when there are too many to follow. */
function measure(root: HTMLElement): Map<string, [number, number]> {
  const places = new Map<string, [number, number]>()
  const items = root.querySelectorAll<HTMLElement>('[data-glide]')
  if (items.length > MANY) return places
  for (const el of items) {
    let x = 0,
      y = 0
    let at: HTMLElement | null = el
    for (; at && at !== root && root.contains(at); at = at.offsetParent as HTMLElement | null) {
      x += at.offsetLeft
      y += at.offsetTop
    }
    // The list itself may be moving, with a side panel: only places inside it count.
    if (at !== root) {
      x -= root.offsetLeft
      y -= root.offsetTop
    }
    places.set(el.dataset.glide!, [x, y])
  }
  return places
}

/**
 * Inside `container`, an item with `data-glide="key"` slides to its new place when the list changes,
 * and fades in there when it is new. A new `scope` is another list, which just shows.
 */
export function useGlide(container: RefObject<HTMLElement | null>, scope: string, enabled = true) {
  const last = useRef({ scope: '', places: new Map<string, [number, number]>() })
  const watching = useRef<{ root: HTMLElement; observer: ResizeObserver } | null>(null)
  useEffect(() => () => {
    watching.current?.observer.disconnect()
    watching.current = null
  }, [])
  useLayoutEffect(() => {
    const root = container.current
    if (!root) return
    if (watching.current?.root !== root) {
      watching.current?.observer.disconnect()
      // Another size moves the items without a change in the list. The next change must not slide them for it.
      const observer = new ResizeObserver(() => { last.current.places = measure(root) })
      observer.observe(root)
      watching.current = { root, observer }
    }
    const before = last.current
    const places = measure(root)
    last.current = { scope, places }
    if (before.scope !== scope || !enabled || still()) return
    for (const el of root.querySelectorAll<HTMLElement>('[data-glide]')) {
      const to = places.get(el.dataset.glide!)
      const from = before.places.get(el.dataset.glide!)
      if (!to) continue
      if (!from) el.animate([{ transform: "translateY(2px)" }, { transform: "none" }], TIMING)
      else if (from[0] !== to[0] || from[1] !== to[1])
        // Added on top of a slide still under way, so a second change never makes it jump.
        el.animate([{ transform: `translate(${from[0] - to[0]}px, ${from[1] - to[1]}px)` }, { transform: 'none' }], {
          ...TIMING,
          composite: 'add'
        })
    }
  })
}
