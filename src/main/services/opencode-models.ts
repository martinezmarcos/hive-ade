import { tmpdir } from 'node:os'
import { HiveError, type HarnessModel } from '@shared/contract'
import { runCommand } from './command'
import type { Env } from './shell-env'

/** One per line, as `provider/model`. A provider such as OpenRouter has more slashes after that. */
export const parseOpenCodeModels = (output: string): HarnessModel[] =>
  [...new Set(output.split('\n').map((line) => line.trim()).filter((line) => /^[\w@][\w.@-]*\/\S+$/.test(line)))].map((id) => ({ id, name: id }))

/** Those of the providers the user connected. With a server of its own, or it would leave its background one running. */
export const openCodeModels = (file: string, env: Env): Promise<HarnessModel[]> =>
  new Promise((resolve, reject) => {
    const child = runCommand(file, ['models', '--standalone'], { env, cwd: tmpdir(), timeout: 20_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 }, (_error, stdout) => {
      const models = parseOpenCodeModels(stdout)
      if (models.length) resolve(models)
      else reject(new HiveError('internal', 'OpenCode did not say which models it has.'))
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end()
  })
