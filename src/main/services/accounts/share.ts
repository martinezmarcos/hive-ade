import { existsSync, linkSync, mkdirSync, statSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

/** Links what the user set up once, so a second login behaves like the first. Credentials are never in the list. */
export function share(from: string, to: string, names: string[]): void {
  mkdirSync(to, { recursive: true, mode: 0o700 })
  for (const name of names) {
    const source = join(from, name)
    if (!existsSync(source) || existsSync(join(to, name))) continue
    try {
      if (process.platform !== 'win32') symlinkSync(source, join(to, name))
      // Windows asks for an administrator for a link to a file, but not for these two.
      else if (statSync(source).isDirectory()) symlinkSync(source, join(to, name), 'junction')
      else linkSync(source, join(to, name))
    } catch (error) {
      // Another disk refuses them. The login still works, with default settings.
      console.warn(`[hive] could not share ${name}`, error)
    }
  }
}
