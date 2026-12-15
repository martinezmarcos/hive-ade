import { closeSync, copyFileSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * A value kept in memory and mirrored to a JSON file. Writes are delayed, merged and atomic. A file
 * that does not parse is set aside as `.corrupt` and never silently overwritten.
 */
export class JsonFile<T> {
  private current: T
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly path: string,
    parse: (raw: unknown) => T
  ) {
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'))
    } catch (error) {
      if (error instanceof SyntaxError) copyFileSync(path, `${path}.corrupt`)
      else if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    this.current = parse(raw)
  }

  get value(): T {
    return this.current
  }

  set(value: T): void {
    this.current = value
    this.timer ??= setTimeout(() => {
      try {
        this.flush()
      } catch (error) {
        console.error(`[hive] could not save ${this.path}`, error)
      }
    }, 200)
  }

  /** Writes now if something is pending. */
  flush(): void {
    if (!this.timer) return
    clearTimeout(this.timer)
    this.timer = null
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
    const temporary = `${this.path}.tmp`
    const file = openSync(temporary, 'w', 0o600)
    try {
      writeSync(file, JSON.stringify(this.current, null, 2))
      fsyncSync(file)
    } finally {
      closeSync(file)
    }
    renameSync(temporary, this.path)
  }
}
