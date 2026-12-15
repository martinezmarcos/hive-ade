import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { Tool, type SymbolName } from './Icons'
import { ScrollArea } from './ScrollArea'

type Point = { left: number; top: number }
function Popup({ at, close, children }: { at: Point; close: (picked: boolean) => void; children: ReactNode }) {
  const pop = useRef<HTMLDivElement>(null)
  const done = useRef(close)
  done.current = close
  useEffect(() => {
    const box = pop.current!
    box.showPopover()
    const zoom = box.offsetWidth ? (box.currentCSSZoom ?? 1) : 1
    const room = { x: innerWidth / zoom, y: innerHeight / zoom }
    box.style.left = Math.max(6, Math.min(at.left / zoom, room.x - box.offsetWidth - 6)) + 'px'
    box.style.top = Math.max(6, Math.min(at.top / zoom + 3, room.y - box.offsetHeight - 6)) + 'px'
    box.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const change = () => {
      if (!box.matches(':popover-open')) done.current(false)
    }
    box.addEventListener('toggle', change)
    return () => box.removeEventListener('toggle', change)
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
  children
}: {
  title: string
  icon?: SymbolName
  children: ReactNode
}) {
  const trigger = useRef<HTMLSpanElement>(null)
  const [at, setAt] = useState<Point | null>(null)
  return (
    <span ref={trigger} className="menu-anchor">
      <Tool
        title={title}
        icon={icon}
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
            if (picked) trigger.current?.querySelector('button')?.focus()
          }}
        >
          {children}
        </Popup>
      )}
    </span>
  )
}

const useContext = create<{ open: { at: Point; items: ReactNode } | null }>(() => ({ open: null }))
/** Opens a menu at the pointer, or under the focused row when it came from the keyboard. */
export function openMenu(e: React.MouseEvent, items: ReactNode) {
  e.preventDefault()
  const box = e.currentTarget.getBoundingClientRect()
  const pointer = e.clientX || e.clientY
  useContext.setState({
    open: { items, at: pointer ? { left: e.clientX, top: e.clientY } : { left: box.left + 20, top: box.bottom } }
  })
}
export function ContextMenu() {
  const open = useContext((s) => s.open)
  if (!open) return null
  return (
    <Popup at={open.at} close={() => useContext.setState({ open: null })}>
      {open.items}
    </Popup>
  )
}
