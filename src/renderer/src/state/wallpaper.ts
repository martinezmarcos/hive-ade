import { useSyncExternalStore } from 'react'
import type { HiveApi, Settings, SystemInfo } from '@shared/contract'
import { luminance, rgbHue, type RGB } from './color'

export type WallpaperMeasure = { darkest: number; brightest: number; hue?: number }
export const UNKNOWN_WALLPAPER: WallpaperMeasure = { darkest: 0, brightest: 1 }

export function measureCells(pixels: Uint8ClampedArray): WallpaperMeasure {
  const values: number[] = []
  const sum: RGB = [0, 0, 0]
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] !== 255) return UNKNOWN_WALLPAPER
    const rgb: RGB = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!]
    values.push(luminance(rgb))
    sum[0] += rgb[0]; sum[1] += rgb[1]; sum[2] += rgb[2]
  }
  if (!values.length) return UNKNOWN_WALLPAPER
  values.sort((a, b) => a - b)
  const hue = rgbHue(sum.map(channel => channel / values.length) as RGB)
  return { darkest: values[Math.floor((values.length - 1) * .01)]!, brightest: values[Math.ceil((values.length - 1) * .99)]!, ...(hue === undefined ? {} : { hue }) }
}

async function measureWallpaper(bytes: Uint8Array | null): Promise<WallpaperMeasure> {
  if (!bytes) return UNKNOWN_WALLPAPER
  try {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
    try {
      let source: CanvasImageSource = image
      let width = image.width, height = image.height
      while (Math.max(width, height) > 64) {
        const ratio = Math.max(.5, 64 / Math.max(width, height))
        width = Math.max(1, Math.round(width * ratio))
        height = Math.max(1, Math.round(height * ratio))
        const canvas = document.createElement('canvas')
        canvas.width = width; canvas.height = height
        const ctx = canvas.getContext('2d')!
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(source, 0, 0, width, height)
        source = canvas
      }
      const canvas = document.createElement('canvas')
      canvas.width = width; canvas.height = height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(source, 0, 0)
      return measureCells(ctx.getImageData(0, 0, width, height).data)
    } finally { image.close() }
  } catch { return UNKNOWN_WALLPAPER }
}

/** Windows has a switch for transparency effects. Without them its materials are flat grey. */
export const reducedTransparency = () => typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-reduced-transparency: reduce)')

let measure = UNKNOWN_WALLPAPER
/** Only one that could be measured, since text over any other has no known contrast. */
let picture: Uint8Array | null = null
const listeners = new Set<() => void>()
export function connectWallpaper(hive: HiveApi, decode = measureWallpaper) {
  let generation = 0, live = true
  async function read() {
    const current = ++generation
    let next = UNKNOWN_WALLPAPER
    let bytes: Uint8Array | null = null
    try {
      bytes = await hive.system.wallpaper()
      next = await decode(bytes)
    } catch { /* Unavailable wallpaper is the worst case. */ }
    if (live && generation === current) {
      measure = next
      picture = next === UNKNOWN_WALLPAPER ? null : bytes
      listeners.forEach(listener => listener())
    }
  }
  const off = hive.on('wallpaper.changed', () => void read())
  // A new object, so everything that depends on it looks again at `showsWindows`.
  const changed = () => { measure = { ...measure }; listeners.forEach(listener => listener()) }
  const transparency = reducedTransparency()
  transparency?.addEventListener('change', changed)
  void read()
  return () => { live = false; off(); transparency?.removeEventListener('change', changed) }
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const getWallpaper = () => measure
export const usePicture = () => useSyncExternalStore(subscribe, () => picture)
/** Whether the system shows the windows behind, blurred. */
export const showsWindows = (s: Settings, system: SystemInfo | null | undefined) =>
  !!system?.blursWindows && s.appearance.material === 'glass' && s.appearance.glassShows === 'windows' && !reducedTransparency()?.matches
/** What to count on for contrast. Another window can be of any color. */
export const behind = (s: Settings, system: SystemInfo | null | undefined, wallpaper: WallpaperMeasure) =>
  showsWindows(s, system) ? UNKNOWN_WALLPAPER : wallpaper
/** Whether something shows through the surfaces. Without a picture to paint, an opaque window has only its flat color. */
export const seesThrough = (s: Settings, system: SystemInfo | null | undefined) =>
  !system || system.transparentWindow || showsWindows(s, system) || (system.paintsWallpaper && picture !== null)
export const useWallpaper = () => useSyncExternalStore(subscribe, getWallpaper)
