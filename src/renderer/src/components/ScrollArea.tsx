import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react'

/** Keep native scrolling and keyboard focus. The draggable thumb takes no layout space. */
export function ScrollArea({
  children,
  className = '',
  horizontal = false,
  fades = false,
  containerRef,
  role,
  label
}: {
  children: ReactNode
  className?: string
  horizontal?: boolean
  /** Shows that there is more with a soft edge, and not with a thumb. The wheel moves it sideways. */
  fades?: boolean
  containerRef?: Ref<HTMLDivElement>
  role?: string
  label?: string
}) {
  const view = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null),
    thumb = useRef<HTMLDivElement>(null)
  const grab = useRef(0)
  useLayoutEffect(() => {
    const viewport = view.current!,
      handle = thumb.current!
    let timeout: ReturnType<typeof setTimeout>
    function update() {
      const size = horizontal ? viewport.clientWidth : viewport.clientHeight
      const total = horizontal ? viewport.scrollWidth : viewport.scrollHeight
      const offset = horizontal ? viewport.scrollLeft : viewport.scrollTop
      viewport.toggleAttribute('data-before', fades && offset > 1)
      viewport.toggleAttribute('data-after', fades && offset + size < total - 1)
      handle.hidden = fades || total <= size || size === 0
      if (handle.hidden) return
      const length = Math.min(size, Math.max(20, (size * size) / total))
      handle.style[horizontal ? 'width' : 'height'] = length + 'px'
      handle.style[horizontal ? 'left' : 'top'] = ((size - length) * offset) / (total - size) + 'px'
    }
    function scroll() {
      update()
      handle.classList.add('scrolling')
      clearTimeout(timeout)
      timeout = setTimeout(() => handle.classList.remove('scrolling'), 650)
    }
    function wheel(e: WheelEvent) {
      // A touchpad already says which way.
      if (e.deltaX || e.ctrlKey || viewport.scrollWidth <= viewport.clientWidth) return
      viewport.scrollLeft += e.deltaY
      e.preventDefault()
    }
    const observer = new ResizeObserver(update)
    observer.observe(viewport)
    observer.observe(content.current!)
    viewport.addEventListener('scroll', scroll, { passive: true })
    if (fades) viewport.addEventListener('wheel', wheel, { passive: false })
    update()
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', scroll)
      viewport.removeEventListener('wheel', wheel)
      clearTimeout(timeout)
    }
  }, [horizontal, fades])
  return (
    <div ref={containerRef} className={'scroll-area ' + className + (horizontal ? ' across' : '')}>
      <div ref={view} className="scroll-viewport">
        <div ref={content} role={role} aria-label={label} className="scroll-content">
          {children}
        </div>
      </div>
      <div
        ref={thumb}
        hidden
        className="scroll-thumb"
        aria-hidden="true"
        onPointerDown={(e) => {
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect()
          grab.current = horizontal ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          const viewport = view.current!,
            box = viewport.getBoundingClientRect(),
            r = e.currentTarget.getBoundingClientRect()
          const position = horizontal ? e.clientX - box.left : e.clientY - box.top,
            len = horizontal ? r.width : r.height
          const fraction = (position - grab.current * len) / ((horizontal ? box.width : box.height) - len)
          if (horizontal) viewport.scrollLeft = fraction * (viewport.scrollWidth - viewport.clientWidth)
          else viewport.scrollTop = fraction * (viewport.scrollHeight - viewport.clientHeight)
        }}
      />
    </div>
  )
}
