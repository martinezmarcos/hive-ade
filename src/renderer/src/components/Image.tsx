import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Tool } from './Icons'
import { PathLine, size } from './PathLine'

export function useBlobUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) return setUrl(null)
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

const MIN = 0.05
const MAX = 16
const clamp = (zoom: number) => Math.min(MAX, Math.max(MIN, zoom))

/** An image, whole or closer. `children` go in the bar of the file. */
export function ImageView({ path, blob, children }: { path: string; blob: Blob; children?: ReactNode }) {
  const url = useBlobUrl(blob)
  const stage = useRef<HTMLDivElement>(null)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const [failed, setFailed] = useState(false)
  /** Null shows all of it, and follows the size of the pane. */
  const [zoom, setZoom] = useState<number | null>(null)
  /** The point of the image that stays under the pointer. */
  const hold = useRef<{ x: number; y: number; atX: number; atY: number } | null>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const whole = natural ? Math.min(1, room.width / natural.width, room.height / natural.height) : 1
  const scale = zoom ?? whole

  useEffect(() => setFailed(false), [blob])
  useLayoutEffect(() => {
    const box = stage.current!
    const measure = () => setRoom({ width: Math.max(1, box.clientWidth - 40), height: Math.max(1, box.clientHeight - 40) })
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    measure()
    return () => observer.disconnect()
  }, [])

  const zoomTo = (next: number | null, at?: { clientX: number; clientY: number }) => {
    const box = stage.current!
    const image = box.querySelector('img')?.getBoundingClientRect()
    const frame = box.getBoundingClientRect()
    const x = at?.clientX ?? frame.left + frame.width / 2
    const y = at?.clientY ?? frame.top + frame.height / 2
    hold.current = image?.width ? { x: (x - image.left) / image.width, y: (y - image.top) / image.height, atX: x, atY: y } : null
    setZoom(next === null ? null : clamp(next))
  }
  useLayoutEffect(() => {
    const box = stage.current!
    const image = box.querySelector('img')?.getBoundingClientRect()
    if (!hold.current || !image) return
    const { x, y, atX, atY } = hold.current
    hold.current = null
    box.scrollLeft += image.left + x * image.width - atX
    box.scrollTop += image.top + y * image.height - atY
  }, [scale])
  const wheel = useRef<(e: WheelEvent) => void>(() => {})
  wheel.current = (e) => {
    // A pinch of the touchpad comes as this too.
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    zoomTo(scale * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.006), e)
  }
  useEffect(() => {
    const box = stage.current!
    const listen = (e: WheelEvent) => wheel.current(e)
    box.addEventListener('wheel', listen, { passive: false })
    return () => box.removeEventListener('wheel', listen)
  }, [])

  const closer = natural && (natural.width * scale > room.width + 40 || natural.height * scale > room.height + 40)
  return (
    <>
      <PathLine path={path}>
        {natural && !failed && <small>{natural.width} × {natural.height} · {size(blob.size)}</small>}
        {children}
        <Tool icon="minimize" title="Zoom out" disabled={!natural || scale <= MIN} onClick={() => zoomTo(scale / 1.4)} />
        <button className="image-zoom" title={zoom === null ? 'Show at its real size' : 'Fit to the pane'} disabled={!natural} onClick={() => zoomTo(zoom === null ? 1 : null)}>{Math.round(scale * 100)}%</button>
        <Tool icon="add" title="Zoom in" disabled={!natural || scale >= MAX} onClick={() => zoomTo(scale * 1.4)} />
      </PathLine>
      <div
        ref={stage}
        className="image-stage"
        data-closer={closer || undefined}
        tabIndex={0}
        aria-label={'Image ' + path}
        onDoubleClick={(e) => zoomTo(zoom === null ? (whole < 1 ? 1 : 2) : null, e)}
        onPointerDown={(e) => {
          if (e.button || !closer) return
          const box = e.currentTarget
          drag.current = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop }
          box.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          e.currentTarget.scrollLeft = drag.current.left - (e.clientX - drag.current.x)
          e.currentTarget.scrollTop = drag.current.top - (e.clientY - drag.current.y)
        }}
        onLostPointerCapture={() => (drag.current = null)}
      >
        {failed ? <p className="empty">This image could not be shown.</p> : url && (
          <img
            src={url}
            alt={path.split('/').at(-1)}
            draggable={false}
            data-pixels={scale >= 4 || undefined}
            style={natural ? { width: natural.width * scale, height: natural.height * scale } : { visibility: 'hidden' }}
            onLoad={(e) => setNatural({ width: e.currentTarget.naturalWidth || 300, height: e.currentTarget.naturalHeight || 300 })}
            onError={() => setFailed(true)}
          />
        )}
      </div>
    </>
  )
}
