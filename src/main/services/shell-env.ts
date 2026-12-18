import { execFile } from 'node:child_process'
import { userInfo } from 'node:os'

export type Env = Record<string, string>

/**
 * Variables that describe the process Hive was started from. Passing them on would make an agent
 * believe it runs inside another agent, another terminal app, or Electron itself.
 */
const INHERITED = /^(ELECTRON_|ORCA_|HIVE_|BASH_FUNC_(?:claude|codex)%%$|CLAUDECODE$|CLAUDE_CODE_|CODEX_(SANDBOX|THREAD)|VSCODE_|TMUX|TERM$|TERM_PROGRAM|COLORTERM$|NODE_ENV$|npm_|INIT_CWD$|CHROME_DESKTOP$|ORIGINAL_XDG_CURRENT_DESKTOP$|APPIMAGE$|APPDIR$|ARGV0$|OWD$|SHLVL$|_$)/

/** An AppImage puts its own folders first in PATH, LD_LIBRARY_PATH and others. Null when nothing else was there. */
function withoutAppImage(value: string): string | null {
  const folder = process.env['APPDIR']
  if (!folder || !value.includes(folder)) return value
  return value.split(':').filter((part) => part && part !== folder && !part.startsWith(`${folder}/`)).join(':') || null
}

export function cleanEnv(env: NodeJS.ProcessEnv): Env {
  return Object.fromEntries(
    Object.entries(env)
      .filter((entry): entry is [string, string] => entry[1] !== undefined && !INHERITED.test(entry[0]))
      // A login Hive gave to the shell it was started from is not the user's own.
      .filter(([name, value]) => !value || env[`HIVE_${name}`] !== value)
      .map(([name, value]) => [name, withoutAppImage(value)] as const)
      .filter((entry): entry is [string, string] => entry[1] !== null)
      // Windows writes it `Path` and ignores case. A plain object does not.
      .map(([name, value]) => [process.platform === 'win32' && /^path$/i.test(name) ? 'PATH' : name, value])
  )
}

export const loginShell = (): string => process.env['SHELL'] || userInfo().shell || '/bin/sh'

const MARK = '__HIVE_ENV__'

/**
 * The environment of an interactive login shell. An app opened from a launcher lacks what the
 * user's shell files add to PATH (mise, nvm, cargo), which is where the agent CLIs live.
 */
export function readShellEnv(shell = loginShell(), timeout = 8_000): Promise<Env> {
  const base = cleanEnv(process.env)
  // Windows gives every program the whole environment of the user.
  if (process.platform === 'win32') return Promise.resolve(base)
  return new Promise((resolve) => {
    const child = execFile(
      shell,
      ['-ilc', `printf '%s' ${MARK}; env -0; printf '%s' ${MARK}`],
      { env: { ...base, TERM: 'dumb' }, timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 },
      (_error, stdout) => {
        // A noisy or failing shell file is fine as long as both marks made it out.
        const body = stdout.split(MARK)[1]
        if (body === undefined || stdout.split(MARK).length < 3) {
          console.warn('[hive] could not read the login shell environment, using the inherited one')
          return resolve(base)
        }
        const entries = body.split('\0').flatMap((line) => {
          const at = line.indexOf('=')
          return at > 0 ? [[line.slice(0, at), line.slice(at + 1)] as const] : []
        })
        resolve(cleanEnv(Object.fromEntries(entries)))
      }
    )
    child.stdin?.end()
  })
}
