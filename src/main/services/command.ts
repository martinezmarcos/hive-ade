import { execFile, spawn } from 'node:child_process'
import { accessSync, constants, existsSync, readFileSync } from 'node:fs'
import { basename, delimiter, dirname, extname, isAbsolute, join } from 'node:path'
import type { Env } from './shell-env'

const windows = process.platform === 'win32'

/** Finds a program on PATH. On Windows only with an extension: npm puts a shell script without one beside each `.cmd`. */
export function findCommand(command: string, path: string): string | null {
  const names = !windows || /\.(exe|com|cmd|bat)$/i.test(command) ? [command] : ['.exe', '.com', '.cmd', '.bat'].map((end) => command + end)
  const folders = isAbsolute(command) ? [''] : /[\\/]/.test(command) ? [] : path.split(delimiter).map((dir) => dir.replace(/^"(.*)"$/, '$1')).filter(isAbsolute)
  for (const folder of folders) {
    for (const name of names) {
      const candidate = folder ? join(folder, name) : name
      try {
        accessSync(candidate, constants.X_OK)
        return candidate
      } catch {
        // The next one.
      }
    }
  }
  return null
}
export const which = async (command: string, path: string): Promise<string | null> => findCommand(command, path)

/** `verbatim` arguments are already written the way the program reads them. */
export type Command = { file: string; args: string[]; verbatim: boolean }

/** The program a `.cmd` made by npm, pnpm or yarn starts. Null for any other script. */
export function shimTarget(shim: string, text: string, path: string): { file: string; first: string[] } | null {
  const match = /^[^\r\n]*?(?:("%_prog%"|"%~dp0\\node\.exe"|\bnode)\s+)?"%(?:~dp0|dp0%)\\([^"%\r\n]+)"\s+%\*/im.exec(text.replace(/^.*\bSET\b.*$/gim, ''))
  if (!match) return null
  const target = join(dirname(shim), match[2]!)
  if (!existsSync(target)) return null
  if (/\.exe$/i.test(target)) return { file: target, first: [] }
  const beside = join(dirname(shim), 'node.exe')
  const node = match[1] ? (existsSync(beside) ? beside : findCommand('node', path)) : null
  return node ? { file: node, first: [target] } : null
}

const META = /([()\][%!^"`<>&|;, *?])/g
/** For cmd.exe, which reads the line twice: once itself and once when the script passes `%*` on. */
const forCmd = (argument: string): string =>
  `"${argument.replace(/[\r\n]+/g, ' ').replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`.replace(META, '^$1').replace(META, '^$1')

/**
 * Windows cannot start a `.cmd` directly, and cmd.exe cuts arguments at a line break and expands
 * `%NAME%` in them. So what npm installed is started without its script.
 */
export function resolveCommand(file: string, args: string[], env: Env): Command {
  if (!windows || !/^\.(cmd|bat)$/i.test(extname(file))) return { file, args, verbatim: false }
  const target = shimTarget(file, readFileSync(file, 'utf8'), env['PATH'] ?? '')
  if (target) return { file: target.file, args: [...target.first, ...args], verbatim: false }
  const line = [file.replace(META, '^$1'), ...args.map(forCmd)].join(' ')
  return { file: env['ComSpec'] ?? env['COMSPEC'] ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true }
}

/** `execFile` and `spawn` for a CLI the user installed, whatever it is installed as. */
export const runCommand: typeof execFile = ((file: string, args: string[], options: { env: Env }, callback: never) => {
  const command = resolveCommand(file, args, options.env)
  return execFile(command.file, command.args, { ...options, windowsHide: true, windowsVerbatimArguments: command.verbatim }, callback)
}) as never
export const startCommand: typeof spawn = ((file: string, args: string[], options: { env: Env }) => {
  const command = resolveCommand(file, args, options.env)
  return spawn(command.file, command.args, { ...options, windowsHide: true, windowsVerbatimArguments: command.verbatim })
}) as never

/** Tells Hive the folder after each command, because Windows does not say where another process is. */
const REPORT_FOLDER =
  "$global:HivePrompt = $function:prompt; function global:prompt { $text = & $global:HivePrompt; [string][char]27 + ']9;9;' + $PWD.ProviderPath + [char]7 + ($text -join '') }"

/** The shell of a new terminal. `chosen` comes from settings, and is empty for the usual one. */
export function shellCommand(chosen: string, usual: string, env: Env): { file: string; args: string[]; name: string } {
  if (!windows) {
    const file = chosen || usual
    return { file, args: ['-l'], name: basename(file) }
  }
  const path = env['PATH'] ?? ''
  const file = chosen
    ? (findCommand(chosen, path) ?? chosen)
    : (findCommand('pwsh', path) ?? join(env['SystemRoot'] ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'))
  const name = basename(file).replace(/\.\w+$/, '').toLowerCase()
  const args = /^(powershell|pwsh)/.test(name) ? ['-NoLogo', '-NoExit', '-Command', REPORT_FOLDER] : /^(ba|z|fi)?sh$/.test(name) ? ['-l'] : []
  return { file, args, name }
}
