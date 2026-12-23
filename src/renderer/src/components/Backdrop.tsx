import { useEffect, useRef, useState } from 'react'
import type { WindowPlacement } from '@shared/contract'
import { hive } from '../api'
import { usePicture } from '../state/wallpaper'

/** The picture is blurred once at this width and stretched, so moving the window only moves a layer. */
const WIDTH = 240
const BLUR = 5

/** The wallpaper cut as the desktop cuts it to fill the display. */
async function paint(canvas: HTMLCanvasElement, picture: Uint8Array, ratio: number, live: () => boolean) {
  const image = await createImageBitmap(new Blob([new Uint8Array(picture)]))
  try {
    if (!live()) return
    const height = Math.max(1, Math.round(WIDTH / ratio))
    canvas.width = WIDTH
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.filter = `blur(${BLUR}px)`
    // Past the edges, or the blur would fade them out.
    const spare = BLUR * 3
    const scale = Math.max((WIDTH + spare * 2) / image.width, (height + spare * 2) / image.height)
    const w = image.width * scale, h = image.height * scale
    ctx.drawImage(image, (WIDTH - w) / 2, (height - h) / 2, w, h)
  } finally {
    image.close()
  }
}

/** Stays still on the display while the window moves over it, as if the window were glass. */
export function Backdrop({ covered }: { /** When the blur of the system takes its place. */ covered: 'always' | 'focused' | 'never' }) {
  const [focused, setFocused] = useState(() => document.hasFocus())
  useEffect(() => {
    const change = () => setFocused(document.hasFocus())
    window.addEventListener('focus', change)
    window.addEventListener('blur', change)
    return () => {
      window.removeEventListener('focus', change)
      window.removeEventListener('blur', change)
    }
  }, [])
  const ref = useRef<HTMLCanvasElement>(null)
  const picture = usePicture()
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !picture) return
    let live = true
    let moved = false
    let ratio = 0
    const place = ({ x, y, displayWidth, displayHeight }: WindowPlacement) => {
      canvas.style.width = displayWidth + 'px'
      canvas.style.height = displayHeight + 'px'
      canvas.style.transform = `translate(${-x}px, ${-y}px)`
      const next = displayWidth / displayHeight
      if (next === ratio) return
      ratio = next
      paint(canvas, picture, next, () => live && ratio === next).catch(() => {})
    }
    const off = hive.on('window.moved', (placement) => {
      moved = true
      place(placement)
    })
    hive.system.placement().then((placement) => { if (live && !moved) place(placement) }, () => {})
    return () => { live = false; off() }
  }, [picture])
  return <canvas ref={ref} className="backdrop" data-hidden={covered === 'always' || (covered === 'focused' && focused)} aria-hidden="true" />
}
