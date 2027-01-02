import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { agentUnder, type AgentProcess } from './activity/processes'
import { windowsAgentUnder } from './activity/windows-processes'
import { codexConversation } from './conversations'
import type { Env } from './shell-env'

/** An agent typed into a shell is the shell's child, or a wrapper's. Deeper ones belong to a program. */
const DEPTH = 3
const windows = process.platform === 'win32'
const ID = /^[\w-]{8,100}$/

/** What decides how it runs. Anything else may be a message or a secret, and is neither kept nor repeated. */
const FLAGS = {
  claude: { alone: ['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions'], value: ['--model', '--permission-mode', '--effort'] },
  codex: {
    alone: ['--dangerously-bypass-approvals-and-sandbox', '--yolo', '--full-auto', '--search'],
    value: ['--model', '-m', '--sandbox', '-s', '--ask-for-approval', '-a', '--profile', '-p']
  }
}
/** These answer once and leave, or serve another program. */
const ONCE = { claude: ['-p', '--print'], codex: ['exec', 'e', 'review', 'mcp-server', 'app-server'] }

export const quote = (text: string): string => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`)

/** What PowerShell, cmd.exe and Bash all read the same way. */
const PLAIN = /^[\w@+=:.\/[\]-]+$/

export function keptFlags(agent: 'claude' | 'codex', args: string[]): string[] {
  const { alone, value } = FLAGS[agent]
  const kept: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--') break
    if (alone.includes(arg) || value.some((flag) => flag.startsWith('--') && arg.startsWith(`${flag}=`))) kept.push(arg)
    else if (value.includes(arg) && args[i + 1] !== undefined) kept.push(arg, args[++i]!)
  }
  return kept
}

async function claudeConversation(pid: number, root: string): Promise<string | null> {
  try {
    const { sessionId, cwd } = JSON.parse(await readFile(join(root, 'sessions', `${pid}.json`), 'utf8')) as { sessionId?: unknown; cwd?: unknown }
    if (typeof sessionId !== 'string' || typeof cwd !== 'string' || !ID.test(sessionId)) return null
    // Before the first message there is nothing to go on with, and Claude Code would refuse.
    await stat(join(root, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`))
    return sessionId
  } catch {
    return null
  }
}

/**
 * The command that starts an agent typed into a shell again, going on with its conversation where that
 * can be. Null when it is not an interactive one, such as `claude -p` or a sign-in.
 */
export async function startAgain(found: AgentProcess, base: Env): Promise<string | null> {
  if (found.agent !== 'claude' && found.agent !== 'codex') return null
  const args = (await readFile(`/proc/${found.pid}/cmdline`, 'utf8').catch(() => '')).split('\0').slice(1, -1)
  if (found.agent === 'codex') {
    // Conversations of Codex stay with the login that had them.
    return !args[0] || args[0].startsWith('-') || args[0] === 'resume' ? ['codex', ...keptFlags('codex', args).map(quote)].join(' ') : null
  }
  const root = found.env['CLAUDE_CONFIG_DIR'] || join(base['HOME'] ?? homedir(), '.claude')
  if (args.some((arg) => ONCE.claude.includes(arg)) || !(await stat(join(root, 'sessions', `${found.pid}.json`)).catch(() => null))) return null
  return (await typedAgent(found, base, true))?.command ?? ['claude', ...keptFlags('claude', args).map(quote)].join(' ')
}

/** The process group that has the terminal, and the one of the process itself. */
export async function foreground(pid: number): Promise<{ own: number; front: number } | null> {
  const text = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '')
  // The name is in parentheses and may hold anything.
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ').map(Number)
  return fields.length > 5 ? { own: fields[2]!, front: fields[5]! } : null
}

export const agentIn = (shell: number): Promise<AgentProcess | null> => (windows ? windowsAgentUnder(shell, DEPTH) : agentUnder(shell, DEPTH))

/**
 * The command that goes on with the conversation of an agent the user typed into a shell. Null when
 * there is none, or it cannot be told: only Claude Code and Codex, and on Windows only Claude Code.
 * A login folder that came from Hive is left out: the next shell gets the one in use by then.
 */
export async function typedAgent(found: AgentProcess | null, base: Env, fromHive = false): Promise<{ command: string; sessionId: string } | null> {
  if (found?.agent !== 'claude' && found?.agent !== 'codex') return null
  const { agent, pid, env } = found
  const args = found.args ?? (await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).split('\0').slice(1, -1)
  if (agent === 'claude' ? args.some((arg) => ONCE.claude.includes(arg)) : ONCE.codex.includes(args[0] ?? '')) return null
  const variable = agent === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'
  const folder = env[variable]
  const id = agent === 'claude' ? await claudeConversation(pid, folder || join(homedir(), '.claude')) : await codexConversation(pid)
  if (!id) return null
  const elsewhere = folder && !fromHive && folder !== base[variable] ? [`${variable}=${quote(folder)}`] : []
  if (windows) {
    const flags = keptFlags(agent, args)
    // Each shell there sets a variable and quotes in its own way, and nobody knows which one this is.
    if (agent !== 'claude' || elsewhere.length || !flags.every((flag) => PLAIN.test(flag))) return null
    return { command: ['claude', '--resume', id, ...flags.map((flag) => (/[[\]]/.test(flag) ? `"${flag}"` : flag))].join(' '), sessionId: id }
  }
  const command = [...elsewhere, agent, ...(agent === 'claude' ? ['--resume', id] : ['resume', id]), ...keptFlags(agent, args).map(quote)].join(' ')
  return { command, sessionId: id }
}
