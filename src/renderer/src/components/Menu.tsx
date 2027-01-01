import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { Tool, type SymbolName } from './Icons'
import { ScrollArea } from './ScrollArea'

type Point = { left: number; top: number }
function Popup({ at, close, children }: { at: Point; close: (picked: boolean) => void; children: ReactNode }) {
  const pop = useRef<HTMLDivElement>(null)
  const done = useRef(close)
  done.current = close
  useLayoutEffect(() => {
    const box = pop.current!
    box.showPopover()
    const place = () => {
      const zoom = box.currentCSSZoom || 1
      const width = innerWidth / zoom
      const height = innerHeight / zoom
      box.style.maxWidth = (width - 12) + 'px'
      const viewport = box.querySelector<HTMLElement>('.scroll-viewport')!
      viewport.style.maxHeight = (height - 22) + 'px'
      box.style.left = Math.max(6, Math.min(at.left / zoom, width - box.offsetWidth - 6)) + 'px'
      box.style.top = Math.max(6, Math.min(at.top / zoom + 3, height - box.offsetHeight - 6)) + 'px'
    }
    place()
    window.addEventListener('resize', place)
    box.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const change = () => {
      if (!box.matches(':popover-open')) done.current(false)
    }
    box.addEventListener('toggle', change)
    return () => {
      box.removeEventListener('toggle', change)
      window.removeEventListener('resize', place)
      box.hidePopover()
    }
  }, [at.left, at.top])
  return createPortal(
    <div
      popover="auto"
      ref={pop}
      className="menu"
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const items = [...pop.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) close(true)
      }}
    >
      <ScrollArea>{children}</ScrollArea>
    </div>,
    document.querySelector('.app')!
  )
}

export function Menu({
  title,
  icon = 'more',
  hintSide,
  children
}: {
  title: string
  icon?: SymbolName
  /** To the right, the hint of a row in the sidebar leaves the rows below it in sight. */
  hintSide?: 'bottom' | 'right'
  children: ReactNode
}) {
  const trigger = useRef<HTMLSpanElement>(null)
  const [at, setAt] = useState<Point | null>(null)
  return (
    <span ref={trigger} className="menu-anchor">
      <Tool
        title={title}
        icon={icon}
        hintSide={hintSide}
        aria-expanded={!!at}
        onClick={() => {
          const box = trigger.current!.getBoundingClientRect()
          setAt(at ? null : { left: box.left, top: box.bottom })
        }}
      />
      {at && (
        <Popup
          at={at}
          close={(picked) => {
            setAt(null)
            if (picked || document.activeElement === document.body) trigger.current?.querySelector('button')?.focus()
          }}
        >
          {children}
        </Popup>
      )}
    </span>
  )
}

const useContext = create<{ open: { at: Point; items: ReactNode; origin: HTMLElement } | null }>(() => ({ open: null }))
/** Opens a menu at the pointer, or under the focused row when it came from the keyboard. */
export function openMenu(e: React.MouseEvent, items: ReactNode) {
  e.preventDefault()
  const box = e.currentTarget.getBoundingClientRect()
  const pointer = e.clientX || e.clientY
  useContext.setState({
    open: { items, origin: e.currentTarget as HTMLElement, at: pointer ? { left: e.clientX, top: e.clientY } : { left: box.left + 20, top: box.bottom } }
  })
}
export function ContextMenu() {
  const open = useContext((s) => s.open)
  if (!open) return null
  return (
    <Popup at={open.at} close={picked => {
      useContext.setState({ open: null })
      if (picked || document.activeElement === document.body) open.origin.focus()
    }}>
      {open.items}
    </Popup>
  )
}
