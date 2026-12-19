import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, statSync, symlinkSync } from 'node:fs'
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

/**
 * Links a folder the CLI also makes by itself, moving what a login already has in it. Agents that are
 * running find their own files through the link.
 */
export function shareFolder(from: string, to: string, name: string): void {
  const source = join(from, name)
  const target = join(to, name)
  try {
    mkdirSync(source, { recursive: true, mode: 0o700 })
    const found = lstatSync(target, { throwIfNoEntry: false })
    if (found?.isSymbolicLink()) return
    if (found) {
      for (const entry of readdirSync(target)) if (!existsSync(join(source, entry))) renameSync(join(target, entry), join(source, entry))
      // Refuses when something is left, so nothing is lost. The next start tries again.
      rmdirSync(target)
    }
    symlinkSync(source, target, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    console.warn(`[hive] could not share ${name}`, error)
  }
}
