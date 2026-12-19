import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import { AGENT_IDS, HiveError, type Account, type AgentId, type HiveEvents } from '@shared/contract'
import type { Emit } from './events'

/** An agent that opens agents that open agents would spend an account in minutes. */
const MAX_OPEN = 8

const HELP = `Opens another coding agent in a pane beside this one.

  hive-agent <agent> [options] "what it has to do"
  hive-agent list        the agents and accounts there are

Agents: ${AGENT_IDS.join(', ')}
Options:
  --account <name>   the account it runs with. Without it, the one in use.
  --name <name>      what it is called. Claude Code agents message each other by this name.
  --down             below this pane, not beside it

It knows nothing of this conversation, so say everything it needs. When both are Claude Code, Hive asks it
to send you its result, and the answer of this command says so. Show that result to the user when it comes.
If the answer does not say so, the result stays in its own pane.
The command it starts with is the one the user chose in Hive's settings, under Agents.`

export type AgentCall = { agentId: AgentId; account: string | null; name: string | null; down: boolean; prompt: string }

export function parseCall([agent = '', ...words]: string[]): AgentCall {
  const agentId = AGENT_IDS.find((id) => id === agent)
  if (!agentId) throw new HiveError('invalid', `There is no agent called "${agent}". There are: ${AGENT_IDS.join(', ')}.`)
  const call: AgentCall = { agentId, account: null, name: null, down: false, prompt: '' }
  const rest: string[] = []
  while (words.length) {
    const word = words.shift()!
    if (word === '--') rest.push(...words.splice(0))
    else if (word === '--down') call.down = true
    else if (word === '--account' || word === '--name') {
      const value = words.shift()?.trim()
      if (!value) throw new HiveError('invalid', `${word} needs a value.`)
      call[word === '--name' ? 'name' : 'account'] = value
    // One word. A message can begin with a dash too.
    } else if (/^--?[\w-]+$/.test(word)) throw new HiveError('invalid', `${word} is not an option here. The command agents are opened with is in Hive's settings, under Agents.`)
    else rest.push(word)
  }
  if (call.name && !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u.test(call.name)) throw new HiveError('invalid', 'A name has up to 40 letters, numbers, spaces, dots and dashes.')
  call.prompt = rest.join(' ').trim()
  return call
}

/**
 * Told by address and not by name, because Claude Code renames a conversation as it goes. On Windows it
 * is a pipe, which messages are not sent to by path.
 */
const reportTo = (socket: string): string | null =>
  /^\/[\w./@+-]+\.sock$/.test(socket)
    ? `(Added by Hive: another Claude Code session opened you for this. When you are done, or if you cannot go on, send it your full result with SendMessage, to "uds:${socket}". The user reads it there, not here. If the message cannot be sent, leave the result here.)`
    : null

/**
 * A shell script that leaves its arguments in a file and waits for the answer in another, so it needs no
 * program of Hive's and goes on working in terminals that are older than this window.
 */
const script = (dir: string): string => `#!/bin/sh
# Written by Hive each time it starts.
dir='${dir.replaceAll('\\', '/').replaceAll("'", "'\\''")}'
[ -n "$HIVE_TERMINAL_ID" ] || { echo 'hive-agent works in the terminals of Hive.' >&2; exit 2; }
call=$(mktemp "$dir/XXXXXXXX") || exit 1
trap 'rm -f "$call" "$call.ask" "$call.ok" "$call.no"' EXIT
printf '%s\\0' "$HIVE_TERMINAL_ID" "$CLAUDE_CODE_MESSAGING_SOCKET" "$@" > "$call" && mv "$call" "$call.ask" || exit 1
tries=0
while [ $tries -lt 150 ]; do
  if [ -f "$call.ok" ]; then cat "$call.ok"; exit 0; fi
  if [ -f "$call.no" ]; then cat "$call.no" >&2; exit 1; fi
  tries=$((tries+1))
  sleep 0.2
done
echo 'Hive did not answer. Is its window open?' >&2
exit 1
`

type Deps = {
  emit: Emit
  nameOf: (id: AgentId) => string
  /** Those that are installed and turned on. */
  agents: () => Promise<AgentId[]>
  accounts: () => Promise<Account[]>
  terminals: {
    list: () => Promise<{ id: string; worktreeId: string; title: string; exitCode: number | null }[]>
    openCalled: (input: { worktreeId: string; agentId: AgentId; accountId: string | null; name: string; prompt: string }) => Promise<{ id: string }>
  }
}

/** Lets an agent open another one from its terminal. */
export class AgentCalls {
  readonly bin: string
  private readonly dir: string
  private watcher: FSWatcher | null = null
  /** Opened by another agent, with the terminal that asked. */
  private opened = new Map<string, string>()
  /** One at a time, so that each sees the names and the number of the ones before. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(dataDir: string, private readonly deps: Deps) {
    this.bin = join(dataDir, 'bin')
    this.dir = join(dataDir, 'calls')
  }

  start(): void {
    // Whoever asked the last window is not waiting any more.
    rmSync(this.dir, { recursive: true, force: true })
    for (const folder of [this.dir, this.bin]) mkdirSync(folder, { recursive: true, mode: 0o700 })
    const file = join(this.bin, 'hive-agent')
    writeFileSync(file, script(this.dir))
    chmodSync(file, 0o755)
    this.watcher = watch(this.dir, (_event, name) => {
      if (!name?.endsWith('.ask')) return
      const path = join(this.dir, name)
      let parts: string[]
      try {
        parts = readFileSync(path, 'utf8').split('\0').slice(0, -1)
        rmSync(path)
      } catch {
        // One file raises several events.
        return
      }
      this.queue = this.queue.then(() => this.reply(path.slice(0, -4), parts))
    })
    this.watcher.on('error', (error) => console.error('[hive] stopped hearing agents that open agents', error))
  }

  dispose(): void {
    this.watcher?.close()
  }

  private async reply(call: string, [caller = '', socket = '', ...args]: string[]): Promise<void> {
    const [end, text] = await this.answer(caller, args, socket).then(
      (text) => ['ok', text] as const,
      (error: unknown) => ['no', error instanceof Error ? error.message : String(error)] as const
    )
    try {
      writeFileSync(`${call}.tmp`, `${text}\n`, { mode: 0o600 })
      renameSync(`${call}.tmp`, `${call}.${end}`)
    } catch (error) {
      console.error('[hive] could not answer an agent', error)
    }
  }

  async answer(caller: string, args: string[], socket = ''): Promise<string> {
    if (!args.length || /^(-h|--help|help)$/.test(args[0]!)) return HELP
    if (args[0] === 'list') return this.list()
    const call = parseCall(args)
    const open = (await this.deps.terminals.list()).filter((t) => t.exitCode === null)
    const from = open.find((t) => t.id === caller)
    if (!from) throw new HiveError('not-found', 'Hive does not know this terminal.')
    const alive = [...this.opened].filter(([id]) => open.some((t) => t.id === id))
    this.opened = new Map(alive)
    if (alive.length >= MAX_OPEN) throw new HiveError('conflict', `Agents have ${MAX_OPEN} others open already. Close one first.`)
    if (call.name && open.some((t) => t.title === call.name)) throw new HiveError('conflict', `There is already a terminal called ${call.name}.`)
    let name = call.name
    for (let n = 1; !name; n++) if (!open.some((t) => t.title === `${call.agentId}-${n}`)) name = `${call.agentId}-${n}`
    const account = call.account === null ? null : await this.find(call.agentId, call.account)
    const report = call.agentId === 'claude' && call.prompt ? reportTo(socket) : null
    const prompt = report ? `${call.prompt}\n\n${report}` : call.prompt
    const { id } = await this.deps.terminals.openCalled({ worktreeId: from.worktreeId, agentId: call.agentId, accountId: account?.id ?? null, name, prompt })
    // After the last one it opened, so they stand in the order they came.
    const besideId = alive.filter(([, by]) => by === caller).at(-1)?.[0] ?? caller
    this.opened.set(id, caller)
    this.deps.emit('terminal.opened', { terminalId: id, worktreeId: from.worktreeId, besideId, direction: call.down ? 'column' : 'row' } satisfies HiveEvents['terminal.opened'])
    return [
      `Opened ${this.deps.nameOf(call.agentId)} as ${name}${account ? `, with the account ${account.label}` : ''}.`,
      ...(call.agentId === 'claude' ? [`Claude Code agents can message it by that name with SendMessage, once it has started.`] : []),
      ...(report ? ['It was asked to send you its result when it is done. Show it to the user then.'] : [])
    ].join('\n')
  }

  private async find(agentId: AgentId, asked: string): Promise<Account> {
    const own = (await this.deps.accounts()).filter((a) => a.provider === agentId)
    const found = own.filter((a) => [a.label, a.email, a.id].some((name) => name?.toLowerCase() === asked.toLowerCase()))
    if (found.length > 1) throw new HiveError('invalid', `Several accounts are called ${asked}. Rename one in Hive.`)
    if (!found[0]) throw new HiveError('not-found', own.length ? `There is no account called ${asked}. There are: ${own.map((a) => a.label).join(', ')}.` : `${this.deps.nameOf(agentId)} has no accounts in Hive.`)
    if (found[0].status === 'signed-out') throw new HiveError('signed-out', `${found[0].label} is signed out.`)
    return found[0]
  }

  private async list(): Promise<string> {
    const accounts = await this.deps.accounts()
    return (await this.deps.agents()).map((id) => {
      const own = accounts.filter((a) => a.provider === id && a.status === 'signed-in')
      return [id, ...own.map((a) => `  --account '${a.label}'${a.active ? '  (in use)' : ''}`)].join('\n')
    }).join('\n') || 'No agents are installed.'
  }
}
