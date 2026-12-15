import { useEffect, useState, type ReactNode } from 'react'

/** A side panel that grows in and shrinks out. Its content stays mounted until it has left. */
export function Slide({
  open,
  width,
  className,
  children
}: {
  open: boolean
  width: number
  className: string
  children: ReactNode
}) {
  const [shown, setShown] = useState(open)
  useEffect(() => {
    if (open) {
      setShown(true)
      return
    }
    const timer = setTimeout(() => setShown(false), 460)
    return () => clearTimeout(timer)
  }, [open])
  if (!open && !shown) return null
  return (
    <div className={'slide ' + className} inert={!open} style={{ width: open ? width : 0 }}>
      <div className="slide-inner" style={{ width }}>
        {children}
      </div>
    </div>
  )
}
