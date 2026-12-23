import { tmpdir } from 'node:os'
import { z } from 'zod'
import { HiveError, type HarnessModel } from '@shared/contract'
import { runCommand } from './command'
import type { Env } from './shell-env'

const answer = z.object({
  type: z.literal('control_response'),
  response: z.object({ response: z.object({ models: z.array(z.object({ value: z.string().min(1), displayName: z.string().min(1) })) }) })
})

/** The usual one is left out: a harness says that with null. */
export function parseModels(output: string): HarnessModel[] | null {
  for (const line of output.split('\n')) {
    try {
      const parsed = answer.safeParse(JSON.parse(line))
      if (parsed.success) return parsed.data.response.response.models.filter((m) => m.value !== 'default').map((m) => ({ id: m.value, name: m.displayName }))
    } catch {
      // Not every line is JSON.
    }
  }
  return null
}

/**
 * Starts a session that ends before its first message, so it costs nothing. Its greeting has the models of the account.
 * Hooks and MCP servers stay off: nobody is starting to work.
 */
export const claudeModels = (file: string, env: Env): Promise<HarnessModel[]> =>
  new Promise((resolve, reject) => {
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}']
    const child = runCommand(file, args, { env, cwd: tmpdir(), timeout: 20_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 }, (_error, stdout) => {
      const models = parseModels(stdout)
      if (models?.length) resolve(models)
      else reject(new HiveError('internal', 'Claude Code did not say which models it has.'))
    })
    // It may be gone before it reads this.
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }) + '\n')
  })
