import { HiveError, type AgentId, type AgentInfo, type HiveApi, type Settings } from '@shared/contract'
import { Aliases } from './aliases'
import { runCommand, which } from './command'
import type { Emit } from './events'
import type { Env } from './shell-env'

/** The login an agent runs with. `env` points its CLI at that login's folder. */
export type AgentAccount = { id: string; env: Env }
type Extra = { prompt?: string | undefined; /** Put before the user's own arguments. */ args?: string[]; /** Put after them, so these win. */ over?: string[]; accountId?: string | null; resume?: string | null; /** Another agent opened it. */ called?: boolean; /** Never with full access, whatever the user chose for the agent. */ readOnly?: boolean; /** For agents that can be given one. */ name?: string | undefined }

type Definition = { name: string; binary: string; installHint: string; fullAccess: string[]; /** Opens the session with a first message. */ prompt: (text: string) => string[]; resume?: (id: string) => string[]; named?: (name: string) => string[] }

const AGENTS: Record<AgentId, Definition> = {
  claude: {
    name: 'Claude Code', binary: 'claude', fullAccess: ['--dangerously-skip-permissions'], prompt: (text) => [text],
    resume: (id) => ['--resume', id], named: (name) => ['--name', name],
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

/** PowerShell refuses to run npm's own script on a new Windows, so the other one is named. */
const hintFor = (id: AgentId): string => {
  if (process.platform !== 'win32') return AGENTS[id].installHint
  return id === 'antigravity' ? 'irm https://antigravity.google/cli/install.ps1 | iex' : AGENTS[id].installHint.replace(/^npm /, 'npm.cmd ')
}

/** An alias may name a login folder, but which login an agent runs with is chosen in Hive. */
const LOGIN_FOLDERS = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME']

/** Linux refuses arguments over 128 KB, and Windows a command line over 32 KB. */
export const MAX_PROMPT = process.platform === 'win32' ? 20_000 : 30_000

const readVersion = (file: string, env: Env): Promise<string | null> =>
  new Promise((resolve) => {
    const child = runCommand(file, ['--version'], { env, timeout: 10_000, killSignal: 'SIGKILL' }, (error, stdout) =>
      resolve(error ? null : (/\d+\.\d+[\w.-]*/.exec(stdout)?.[0] ?? null))
    )
    child.stdin?.end()
  })

export class Agents {
  private known: Promise<AgentInfo[]> | null = null
  private aliases = new Aliases()

  constructor(
    private readonly deps: {
      env: Promise<Env>; settings: () => Settings; emit: Emit
      /** The asked account while it exists, else the active one. Null runs the CLI as it is. */
      account?: (id: AgentId, accountId: string | null) => AgentAccount | null
    }
  ) {}

  /** A program, or what an alias of the user's shell stands for. Null when it is neither. */
  private async find(command: string, env: Env): Promise<{ file: string; args: string[]; env: Env } | null> {
    const path = env['PATH'] ?? ''
    const file = await which(command, path)
    if (file) return { file, args: [], env: {} }
    const alias = await this.aliases.expand(command, env)
    const target = alias && (await which(alias.command, path))
    if (!target) return null
    return { file: target, args: alias.args, env: Object.fromEntries(Object.entries(alias.env).filter(([name]) => !LOGIN_FOLDERS.includes(name))) }
  }

  private async detect(): Promise<AgentInfo[]> {
    const env = await this.deps.env
    const settings = this.deps.settings()
    return Promise.all(
      (Object.keys(AGENTS) as AgentId[]).map(async (id) => {
        const { name, binary } = AGENTS[id]
        const binaryPath = await this.find(settings.agents[id].command.trim() || binary, env).then((found) => found?.file ?? null, () => null)
        return { id, name, installHint: hintFor(id), binaryPath, version: binaryPath && (await readVersion(binaryPath, env)) }
      })
    )
  }

  /** Looks the binary up again each time, so a CLI installed a minute ago just works. */
  async launch(id: AgentId, { prompt, args: extra = [], over = [], accountId = null, resume, called, name, readOnly }: Extra = {}): Promise<{ name: string; file: string; args: string[]; env: Env; accountId: string | null }> {
    const agent = Object.hasOwn(AGENTS, id) ? AGENTS[id] : null
    if (!agent) throw new HiveError('invalid', 'Unknown agent.')
    const own = this.deps.settings().agents[id]
    if (!own.enabled) throw new HiveError('invalid', `${agent.name} is turned off in settings.`)
    const account = this.deps.account?.(id, accountId) ?? null
    const base = { ...(await this.deps.env), ...own.env, ...account?.env }
    const line = called && own.calledAs.length ? own.calledAs : null
    const found = await this.find(line?.[0] ?? (own.command.trim() || agent.binary), base)
    if (!found) throw new HiveError('not-installed', line ? `${line[0]} was not found. It is the command for ${agent.name} in Hive's settings.` : `${agent.name} is not installed. Install it with: ${hintFor(id)}`)
    // A leading dash would be read as a flag.
    const first = prompt?.replace(/^[\s-]+/, '').replaceAll('\0', '').slice(0, MAX_PROMPT)
    const full = !readOnly && !line && own.permissions === 'full-access' && (id !== 'opencode' || (await this.isOpenCode2()))
    const args = [
      ...found.args, ...(full ? agent.fullAccess : []), ...extra, ...(line ? line.slice(1) : own.args).filter((arg) => !readOnly || !agent.fullAccess.includes(arg)), ...over, ...(name ? (agent.named?.(name) ?? []) : []), ...(resume ? (agent.resume?.(resume) ?? []) : []), ...(first ? agent.prompt(first) : [])
    ]
    return { name: agent.name, file: found.file, args, env: { ...base, ...found.env }, accountId: account?.id ?? null }
  }

  /** The CLI with no account chosen, for asking it about its logins. Works for an agent turned off in settings too. */
  locate = async (id: AgentId): Promise<{ file: string; env: Env }> => {
    const own = this.deps.settings().agents[id]
    const env = { ...(await this.deps.env), ...own.env }
    const found = await this.find(own.command.trim() || AGENTS[id].binary, env)
    if (!found) throw new HiveError('not-installed', `${AGENTS[id].name} is not installed. Install it with: ${hintFor(id)}`)
    return { file: found.file, env: { ...env, ...found.env } }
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
