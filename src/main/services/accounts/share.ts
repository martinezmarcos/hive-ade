import { existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

/** Links what the user set up once, so a second login behaves like the first. Credentials are never in the list. */
export function share(from: string, to: string, names: string[]): void {
  mkdirSync(to, { recursive: true, mode: 0o700 })
  for (const name of names) {
    const source = join(from, name)
    if (!existsSync(source) || existsSync(join(to, name))) continue
    try {
      symlinkSync(source, join(to, name))
    } catch (error) {
      // Windows may refuse links. The login still works, with default settings.
      console.warn(`[hive] could not share ${name}`, error)
    }
  }
}
