import type { Env } from '../shell-env'

/** The folder with one file per command, naming the login folder it uses. Open shells read it each time. */
const FOLDER = 'HIVE_ACCOUNTS'
/** What Hive gave, kept beside it, so that a folder the user names is told apart and respected. */
export const mark = (variable: string): string => `HIVE_${variable}`
export const pointer = (command: string): string => `use-${command}`

/**
 * Bash takes functions from its environment, so nothing is added to the user's shell files, and one
 * of theirs with the same name wins. Aliases reach it too. Other shells keep the login they started with.
 */
const follow = (command: string, variable: string): string => `() {
  local folder
  if [ -r "\${${FOLDER}-}/${pointer(command)}" ] && [ "\${${variable}-}" = "\${${mark(variable)}-}" ]; then
    folder=$(< "$${FOLDER}/${pointer(command)}")
    if [ -n "$folder" ]; then ${variable}="$folder" ${mark(variable)}="$folder" command ${command} "$@"
    else command env -u ${variable} -u ${mark(variable)} ${command} "$@"; fi
  else command ${command} "$@"; fi
}`

/** `folder` is null for the CLI's own login. */
export function shellEnv(dir: string, uses: { command: string; variable: string; folder: string | null }[]): Env {
  const env: Env = process.platform === 'win32' ? {} : { [FOLDER]: dir }
  for (const { command, variable, folder } of uses) {
    if (folder) Object.assign(env, { [variable]: folder, [mark(variable)]: folder })
    if (process.platform !== 'win32') env[`BASH_FUNC_${command}%%`] = follow(command, variable)
  }
  return env
}
