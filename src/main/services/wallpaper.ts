import { watch, type FSWatcher } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Emit } from './events'

const MAX_BYTES = 64 * 1024 * 1024
const IMAGE = /\.(png|jpe?g|webp|avif|gif|bmp)$/i

/**
 * The picture behind the window. The compositor never shows an app what it covers, but Omarchy keeps
 * a link to the wallpaper, and Windows a copy of it. Other desktops, and videos, give null.
 */
export class Wallpaper {
  private readonly watchers: FSWatcher[] = []
  private timer: NodeJS.Timeout | null = null
  private last: string | null = null

  constructor(private readonly deps: { home: string; emit: Emit; /** The folder of Windows with its copy. */ themes?: string }) {}

  private links(): string[] {
    if (this.deps.themes) return [join(this.deps.themes, 'TranscodedWallpaper')]
    return [join(this.deps.home, '.local/state/omarchy/current/background'), join(this.deps.home, '.config/omarchy/current/background')]
  }

  private async find(): Promise<{ path: string; key: string } | null> {
    for (const link of this.links()) {
      try {
        const path = await realpath(link)
        const info = await stat(path)
        if (info.isFile() && info.size <= MAX_BYTES && (this.deps.themes || IMAGE.test(path))) return { path, key: `${path}:${info.mtimeMs}:${info.size}` }
        return null
      } catch {
        // Not this one.
      }
    }
    return null
  }

  async read(): Promise<Uint8Array | null> {
    const found = await this.find()
    return found && readFile(found.path).catch(() => null)
  }

  async start(): Promise<void> {
    this.last = (await this.find())?.key ?? null
    for (const link of this.links()) {
      try {
        // The link is replaced, so its folder is what can be watched.
        const watcher = watch(dirname(link), (_event, name) => {
          if (name === null || name === basename(link) || name === 'theme') this.check()
        })
        watcher.on('error', () => watcher.close())
        this.watchers.push(watcher)
      } catch {
        // This desktop keeps none here.
      }
    }
  }

  /** A new theme changes several files, one after another. */
  private check(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(async () => {
      const key = (await this.find())?.key ?? null
      if (key === this.last) return
      this.last = key
      this.deps.emit('wallpaper.changed', null)
    }, 150)
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer)
    for (const watcher of this.watchers) watcher.close()
  }
}
