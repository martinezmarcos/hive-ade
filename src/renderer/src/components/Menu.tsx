import { ScrollArea } from './ScrollArea'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Tool, type SymbolName } from './Icons'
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
  const pop = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const box = pop.current!,
      button = trigger.current!.getBoundingClientRect()
    box.showPopover()
    const zoom = box.getBoundingClientRect().width / box.offsetWidth
    box.style.left = Math.max(6, Math.min(button.left / zoom, innerWidth / zoom - box.offsetWidth - 6)) + 'px'
    box.style.top =
      Math.max(6, Math.min(button.bottom / zoom + 3, innerHeight / zoom - box.offsetHeight - 6)) + 'px'
    box.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const change = () => {
      if (!box.matches(':popover-open')) setOpen(false)
    }
    box.addEventListener('toggle', change)
    return () => box.removeEventListener('toggle', change)
  }, [open])
  return (
    <span ref={trigger} className="menu-anchor">
      <Tool title={title} icon={icon} aria-expanded={open} onClick={() => setOpen(!open)} />
      {open &&
        createPortal(
          <div
            popover="auto"
            ref={pop}
            className="menu"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('button')) {
                setOpen(false)
                trigger.current?.querySelector('button')?.focus()
              }
            }}
          >
            <ScrollArea>{children}</ScrollArea>
          </div>,
          document.querySelector('.app')!
        )}
    </span>
  )
}
