import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { HiveError, type AgentId, type AgentInfo, type HiveApi, type Settings } from '@shared/contract'
import type { Emit } from './events'
import type { Env } from './shell-env'

/** The login an agent runs with. `env` points its CLI at that login's folder. */
export type AgentAccount = { id: string; env: Env }
type Extra = { prompt?: string | undefined; /** Put before the user's own arguments. */ args?: string[]; accountId?: string | null; resume?: string | null }

type Definition = { name: string; binary: string; installHint: string; fullAccess: string[]; /** Opens the session with a first message. */ prompt: (text: string) => string[]; resume?: (id: string) => string[] }

const AGENTS: Record<AgentId, Definition> = {
  claude: {
    name: 'Claude Code', binary: 'claude', fullAccess: ['--dangerously-skip-permissions'], prompt: (text) => [text],
    resume: (id) => ['--resume', id],
    installHint: 'npm install -g @anthropic-ai/claude-code'
  },
  codex: {
    name: 'Codex', binary: 'codex', fullAccess: ['--dangerously-bypass-approvals-and-sandbox'], prompt: (text) => [text],
    resume: (id) => ['resume', id],
    installHint: 'npm install -g @openai/codex'
  },
  antigravity: {
    name: 'Antigravity', binary: 'agy', fullAccess: ['--dangerously-skip-permissions'], prompt: (text) => ['--prompt-interactive', text],
    installHint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash'
  },
  opencode: {
    // Version 1 has no flag for this, and its own config decides.
    name: 'OpenCode', binary: 'opencode', fullAccess: ['--auto'], prompt: (text) => ['--prompt', text],
    resume: (id) => ['--session', id],
    installHint: 'npm install -g opencode-ai'
  }
}

export async function which(command: string, path: string): Promise<string | null> {
  const candidates = isAbsolute(command) ? [command] : command.includes('/') ? [] : path.split(delimiter).filter(isAbsolute).map((dir) => join(dir, command))
  for (const candidate of candidates) {
    if (await access(candidate, constants.X_OK).then(() => true, () => false)) return candidate
  }
  return null
}

const readVersion = (file: string, env: Env): Promise<string | null> =>
  new Promise((resolve) => {
    const child = execFile(file, ['--version'], { env, timeout: 10_000, killSignal: 'SIGKILL' }, (error, stdout) =>
      resolve(error ? null : (/\d+\.\d+[\w.-]*/.exec(stdout)?.[0] ?? null))
    )
    child.stdin?.end()
  })

export class Agents {
  private known: Promise<AgentInfo[]> | null = null

  constructor(
    private readonly deps: {
      env: Promise<Env>; settings: () => Settings; emit: Emit
      /** The asked account while it exists, else the active one. Null runs the CLI as it is. */
      account?: (id: AgentId, accountId: string | null) => AgentAccount | null
    }
  ) {}

  private async detect(): Promise<AgentInfo[]> {
    const env = await this.deps.env
    const settings = this.deps.settings()
    return Promise.all(
      (Object.keys(AGENTS) as AgentId[]).map(async (id) => {
        const { name, binary, installHint } = AGENTS[id]
        const binaryPath = await which(settings.agents[id].command.trim() || binary, env['PATH'] ?? '')
        return { id, name, installHint, binaryPath, version: binaryPath && (await readVersion(binaryPath, env)) }
      })
    )
  }

  /** Looks the binary up again each time, so a CLI installed a minute ago just works. */
  async launch(id: AgentId, { prompt, args: extra = [], accountId = null, resume }: Extra = {}): Promise<{ name: string; file: string; args: string[]; env: Env; accountId: string | null }> {
    const agent = Object.hasOwn(AGENTS, id) ? AGENTS[id] : null
    if (!agent) throw new HiveError('invalid', 'Unknown agent.')
    const own = this.deps.settings().agents[id]
    if (!own.enabled) throw new HiveError('invalid', `${agent.name} is turned off in settings.`)
    const account = this.deps.account?.(id, accountId) ?? null
    const env = { ...(await this.deps.env), ...own.env, ...account?.env }
    const file = await which(own.command.trim() || agent.binary, env['PATH'] ?? '')
    if (!file) throw new HiveError('not-installed', `${agent.name} is not installed. Install it with: ${agent.installHint}`)
    // A leading dash would be read as a flag, and Linux refuses arguments over 128 KB.
    const first = prompt?.replace(/^[\s-]+/, '').replaceAll('\0', '').slice(0, 30_000)
    const full = own.permissions === 'full-access' && (id !== 'opencode' || (await this.isOpenCode2()))
    const args = [
      ...(full ? agent.fullAccess : []), ...extra, ...own.args, ...(resume ? (agent.resume?.(resume) ?? []) : []), ...(first ? agent.prompt(first) : [])
    ]
    return { name: agent.name, file, args, env, accountId: account?.id ?? null }
  }

  /** The CLI with no account chosen, for asking it about its logins. Works for an agent turned off in settings too. */
  locate = async (id: AgentId): Promise<{ file: string; env: Env }> => {
    const own = this.deps.settings().agents[id]
    const env = { ...(await this.deps.env), ...own.env }
    const file = await which(own.command.trim() || AGENTS[id].binary, env['PATH'] ?? '')
    if (!file) throw new HiveError('not-installed', `${AGENTS[id].name} is not installed. Install it with: ${AGENTS[id].installHint}`)
    return { file, env }
  }

  /** From version 2 it takes a session id of our choice, and reports its state. */
  isOpenCode2 = async (): Promise<boolean> => {
    const version = (await this.api.list()).find((a) => a.id === 'opencode')?.version
    return parseInt(version ?? '', 10) >= 2
  }

  nameOf = (id: AgentId): string => AGENTS[id].name

  readonly api: HiveApi['agents'] = {
    list: () => (this.known ??= this.detect()),
    refresh: async () => {
      this.known = this.detect()
      const agents = await this.known
      this.deps.emit('agents.changed', agents)
      return agents
    }
  }
}
