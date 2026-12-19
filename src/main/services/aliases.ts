import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { HiveError } from '@shared/contract'
import { loginShell, type Env } from './shell-env'

const MARK = '__HIVE_ALIASES__'
/** Long enough for agents looked up together to share one shell, short enough to see an alias just written. */
const KEEP_MS = 3_000
const ASSIGNMENT = /^([A-Za-z_]\w*)=([\s\S]*)$/

/** Splits by lines and words as a shell does. `plain` is false where the shell would do more than that. */
function words(text: string): { word: string; plain: boolean }[][] {
  const lines: { word: string; plain: boolean }[][] = [[]]
  let word: string | null = null
  let plain = true
  const end = () => {
    if (word !== null) lines.at(-1)!.push({ word, plain })
    word = null
    plain = true
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    // zsh writes $'...' around what has line breaks or control characters.
    if (c === '$' && text[i + 1] === "'") continue
    if (c === "'") {
      const close = text.indexOf("'", i + 1)
      word = (word ?? '') + text.slice(i + 1, close < 0 ? undefined : close)
      if (close < 0) plain = false
      i = close < 0 ? text.length : close
    } else if (c === '"') {
      word ??= ''
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === '\\' && /["\\$`]/.test(text[i + 1] ?? '')) i++
        else if (/[$`]/.test(text[i]!)) plain = false
        word += text[i]
      }
      if (i >= text.length) plain = false
    } else if (c === '\\' && i + 1 < text.length) word = (word ?? '') + text[++i]
    else if (c === '\n') {
      end()
      lines.push([])
    } else if (/\s/.test(c)) end()
    else {
      if (/[$`|&;<>()*?[\]{}#!]/.test(c)) plain = false
      word = (word ?? '') + c
    }
  }
  end()
  return lines
}

/** What `alias` prints: `alias x='y'` in bash, `x='y'` in zsh and sh, `alias x 'y'` in fish. */
export function parseAliases(text: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const line of words(text)) {
    const [first, second, ...more] = line.map((w) => w.word).slice(line[0]?.word !== 'alias' ? 0 : line[1]?.word === '--' ? 2 : 1)
    if (first === undefined || more.length) continue
    const at = first.indexOf('=')
    if (second !== undefined) found.set(first, second)
    else if (at > 0) found.set(first.slice(0, at), first.slice(at + 1))
  }
  return found
}

export type Expanded = { command: string; args: string[]; env: Env }

/** Null when there is no such alias. One that needs a shell to run is refused, not guessed. */
export function expandAlias(name: string, aliases: Map<string, string>): Expanded | null {
  if (!aliases.has(name)) return null
  const seen = new Set<string>()
  let command = name
  let args: string[] = []
  let env: Env = {}
  // As in a shell, an alias can name another one, and one that names itself means the program.
  while (aliases.has(command) && !seen.has(command)) {
    seen.add(command)
    const parts = words(aliases.get(command)!.trim()).flat()
    const home = (text: string) => text.replace(/^~(?=\/|$)/, homedir()).replace(/^\$(?:HOME|\{HOME\})(?=\/|$)/, homedir())
    const read = parts.map(({ word, plain }) => {
      const [, variable, value] = ASSIGNMENT.exec(word) ?? []
      const done = variable === undefined ? home(word) : `${variable}=${home(value!)}`
      if (!plain && (done === word || /[$`|&;<>()*?[\]{}#!]/.test(done))) throw new HiveError('invalid', `The alias ${name} does more than start a program, so Hive cannot use it. Write the command in Hive's settings, under Agents.`)
      return done
    })
    const own: Env = {}
    while (read.length) {
      const [, variable, value] = ASSIGNMENT.exec(read[0]!) ?? []
      if (variable === undefined) break
      own[variable] = value!
      read.shift()
    }
    if (!read.length) return null
    command = read[0]!
    args = [...read.slice(1), ...args]
    env = { ...own, ...env }
  }
  return { command, args, env }
}

/** The aliases of an interactive login shell, the one Hive's terminals have. Empty if it does not say. */
export function readAliases(env: Env, shell = loginShell(), timeout = 8_000): Promise<Map<string, string>> {
  if (process.platform === 'win32') return Promise.resolve(new Map())
  return new Promise((resolve) => {
    const child = execFile(
      shell, ['-ilc', `echo ${MARK}; alias; echo ${MARK}`],
      { env: { ...env, TERM: 'dumb' }, timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 },
      (_error, stdout) => {
        const parts = stdout.split(MARK)
        resolve(parts.length < 3 ? new Map() : parseAliases(parts[1]!))
      }
    )
    child.stdin?.end()
  })
}

export class Aliases {
  private last: { at: number; read: Promise<Map<string, string>> } | null = null

  async expand(name: string, env: Env): Promise<Expanded | null> {
    if (!this.last || Date.now() - this.last.at > KEEP_MS) this.last = { at: Date.now(), read: readAliases(env) }
    return expandAlias(name, await this.last.read)
  }
}
