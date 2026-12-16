import { execFile, spawn } from 'node:child_process'
import { HiveError, type FontFamily } from '@shared/contract'
import type { Env } from './shell-env'

/** A wrong command fails at once. One still running after this has opened. */
const OPENED_MS = 1_500

/** Lines of `fc-list : family spacing`. A family may carry names in several languages; the first is the usual one. */
export function parseFonts(text: string): FontFamily[] {
  const fonts = new Map<string, boolean>()
  for (const line of text.split('\n')) {
    const [names = '', ...rest] = line.split(':')
    const name = names.split(/(?<!\\),/)[0]!.replace(/\\(.)/g, '$1').trim()
    if (!name || name.startsWith('.')) continue
    // 100 is fixed width, and 90 fixed with double-width glyphs. Many Nerd Fonts leave it out.
    const monospace = /spacing=(100|90)/.test(rest.join(':')) || /\b(mono|code|nf|nfm)\b/i.test(name)
    fonts.set(name, (fonts.get(name) ?? false) || monospace)
  }
  return [...fonts].map(([name, monospace]) => ({ name, monospace })).sort((a, b) => a.name.localeCompare(b.name))
}

export const listFonts = (env: Env): Promise<FontFamily[]> =>
  new Promise((resolve) =>
    execFile('fc-list', [':', 'family', 'spacing'], { env, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) =>
      resolve(error ? [] : parseFonts(stdout))
    )
  )

/** Opens a folder in another app and leaves it running on its own. */
export function openIn(command: string, path: string, env: Env): Promise<void> {
  return new Promise((resolve, reject) => {
    const options = { env, cwd: path, detached: true, stdio: 'ignore' as const }
    // The path is an argument and never part of the script, so no name can run anything.
    const child = process.platform === 'win32'
      ? spawn(command, [`"${path}"`], { ...options, shell: true })
      : spawn('/bin/sh', ['-c', `${command} "$1"`, 'hive', path], options)
    const fail = (why: string) => reject(new HiveError('invalid', `"${command}" ${why}.`))
    const timer = setTimeout(resolve, OPENED_MS)
    child.once('error', () => (clearTimeout(timer), fail('could not start')))
    child.once('exit', (code) => {
      clearTimeout(timer)
      if (code) fail(code === 127 ? 'was not found' : `failed with code ${code}`)
      else resolve()
    })
    child.unref()
  })
}
