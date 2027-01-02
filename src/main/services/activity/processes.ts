import { readdir, readFile, readlink } from 'node:fs/promises'
import type { AgentId } from '@shared/contract'

export type AgentProcess = {
  agent: AgentId
  pid: number
  env: Record<string, string>
  /** Conversation files it holds open. Only Codex does. */
  files: string[]
  /** What it was started with. Only on Windows, where there is no /proc to ask later. */
  args?: string[]
}

export const BINARIES: Record<string, AgentId> = { claude: 'claude', codex: 'codex', opencode: 'opencode', agy: 'antigravity' }
const ROLLOUT = /\/rollout-[^/]+\.jsonl$/
const MAX_DEPTH = 5

/**
 * The agent running under a terminal's process, which may be a shell the user typed it into. Stops at
 * the first one, because below it are only the programs it runs. Null where there is no /proc.
 */
export async function agentUnder(pid: number, depth = MAX_DEPTH): Promise<AgentProcess | null> {
  const name = (await readFile(`/proc/${pid}/comm`, 'utf8').catch(() => '')).trim()
  const agent = Object.hasOwn(BINARIES, name) ? BINARIES[name]! : null
  if (agent) return { agent, pid, env: await environment(pid), files: agent === 'codex' ? await openRollouts(pid) : [] }
  if (!name || !depth) return null
  for (const child of await childrenOf(pid)) {
    const found = await agentUnder(child, depth - 1)
    if (found) return found
  }
  return null
}

export type RunningCommand = { text: string; output: string }

/** Letters and digits only, because the shell quotes the command again. */
export const bare = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '')

/** The commands Claude Code is running. It sends what each one prints to a file of its own. */
export async function commandsOf(pid: number): Promise<RunningCommand[]> {
  const found = await Promise.all((await childrenOf(pid)).map(async (child) => {
    const output = await readlink(`/proc/${child}/fd/1`).catch(() => '')
    if (!/\/tasks\/[\w-]+\.output$/.test(output)) return null
    return { output, text: bare(await readFile(`/proc/${child}/cmdline`, 'utf8').catch(() => '')) }
  }))
  return found.filter((command): command is RunningCommand => command !== null)
}

async function childrenOf(pid: number): Promise<number[]> {
  const threads = await readdir(`/proc/${pid}/task`).catch(() => [])
  const lists = await Promise.all(threads.map((thread) => readFile(`/proc/${pid}/task/${thread}/children`, 'utf8').catch(() => '')))
  return [...new Set(lists.join(' ').split(/\s+/).filter(Boolean).map(Number))]
}

/** Only where each keeps its files. The rest of an environment may hold secrets and is not kept. */
async function environment(pid: number): Promise<Record<string, string>> {
  const text = await readFile(`/proc/${pid}/environ`, 'utf8').catch(() => '')
  return Object.fromEntries(text.split('\0').flatMap((pair) => {
    const at = pair.indexOf('=')
    const key = pair.slice(0, at)
    return key === 'CLAUDE_CONFIG_DIR' || key === 'CODEX_HOME' ? [[key, pair.slice(at + 1)]] : []
  }))
}

async function openRollouts(pid: number): Promise<string[]> {
  const folder = `/proc/${pid}/fd`
  const links = await Promise.all((await readdir(folder).catch(() => [])).map((fd) => readlink(`${folder}/${fd}`).catch(() => '')))
  return [...new Set(links.filter((path) => ROLLOUT.test(path)))].sort()
}
