import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import { AGENT_IDS, HiveError, type Account, type AgentId, type Harness, type HiveEvents } from '@shared/contract'
import type { Emit } from './events'
import { keepsAnswers } from './last-answer'
import type { CalledAgent } from './terminals'

/** An agent that opens agents that open agents would spend an account in minutes. */
const MAX_OPEN = 8

/** Claude Code stops a command after two minutes unless it asked for more. */
const WAIT_MIN = 1.5
const MAX_WAIT_MIN = 120
const LOOK_MS = 1_000
/** An agent says it is done a moment before its last words are on disk. */
const WRITTEN_MS = 5_000
/** What the one that asked keeps in its context for the rest of its work. */
const MAX_ANSWER = 3_000

const HELP = `Opens another coding agent in a pane beside this one.

  hive-agent <agent> [options] "what it has to do"
  hive-agent bot <name> "what it has to do"
                         opens a bot of the user, with its own role and account
  hive-agent list        the agents, accounts and bots there are
  hive-agent tell <name> "more"
                         goes on with one that is open and has finished
  hive-agent result <name> [--wait <minutes>] [--full]
                         waits until that agent is done, and prints what it answered

Agents: ${AGENT_IDS.join(', ')}
Options:
  --account <name>   the account it runs with. Without it, the one in use.
  --name <name>      what it is called. Claude Code agents message each other by this name.
  --down             below this pane, not beside it

It knows nothing of this conversation, so say everything it needs. When it is done, get its answer with
hive-agent result. A long one is cut: --full prints all of it, so look for what you need in there instead of
reading everything. It waits up to ${WAIT_MIN} minutes, or what --wait says, up to ${MAX_WAIT_MIN}. If you can run commands in the
background, run it there with a long --wait and go on with your work.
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
const canReport = (socket: string): boolean => /^\/[\w./@+-]+\.sock$/.test(socket)

/** Its last message is what `hive-agent result` gives, and only its beginning when it is long. */
const ending = (socket: string | null): string =>
  `(Added by Hive: another agent opened you for this and reads your last message. Begin it with a summary of up to 15 lines: what you did or found, the files, and what is still open. Details go after that.${
    socket ? ` When you are done, or if you cannot go on, first send only that summary with SendMessage, to "uds:${socket}". If it cannot be sent, go on without it.` : ''})`

export type ResultCall = { name: string; waitMs: number; full: boolean }

export function parseResult(words: string[]): ResultCall {
  let waitMs = WAIT_MIN * 60_000
  let full = false
  const name: string[] = []
  for (let i = 0; i < words.length; i++) {
    if (words[i] === '--full') full = true
    else if (words[i] === '--wait') {
      const minutes = Number(words[++i] || NaN)
      if (!(minutes >= 0 && minutes <= MAX_WAIT_MIN)) throw new HiveError('invalid', `--wait takes minutes, up to ${MAX_WAIT_MIN}.`)
      waitMs = minutes * 60_000
    } else name.push(words[i]!)
  }
  if (!name.length) throw new HiveError('invalid', 'Say which agent: hive-agent result <name>.')
  return { name: name.join(' ').trim(), waitMs, full }
}

/** Cut at the end of a line. */
function shorten(text: string, name: string): string {
  if (text.length <= MAX_ANSWER) return text
  const cut = text.lastIndexOf('\n', MAX_ANSWER)
  const shown = text.slice(0, cut > MAX_ANSWER / 2 ? cut : MAX_ANSWER)
  return `${shown}\n\n[${text.length - shown.length} more characters. All of it: hive-agent result '${name}' --full]`
}

/**
 * A shell script that leaves its arguments in a file and waits for the answer in another, so it needs no
 * program of Hive's and goes on working in terminals that are older than this window.
 */
const script = (dir: string): string => `#!/bin/sh
# Written by Hive each time it starts.
dir='${dir.replaceAll('\\', '/').replaceAll("'", "'\\''")}'
[ -n "$HIVE_TERMINAL_ID" ] || { echo 'hive-agent works in the terminals of Hive.' >&2; exit 2; }
call=$(mktemp "$dir/XXXXXXXX") || exit 1
trap 'rm -f "$call" "$call.ask" "$call.ok" "$call.no" "$call.on"' EXIT
trap 'exit 1' HUP INT TERM
# Hive waits for the other agent, for as long as this file is here.
[ "$1" != result ] || : > "$call.on"
printf '%s\\0' "$HIVE_TERMINAL_ID" "$CLAUDE_CODE_MESSAGING_SOCKET" "$@" > "$call" && mv "$call" "$call.ask" || exit 1
tries=0
while [ $tries -lt 150 ]; do
  if [ -f "$call.ok" ]; then cat "$call.ok"; exit 0; fi
  if [ -f "$call.no" ]; then cat "$call.no" >&2; exit 1; fi
  if [ "$1" = result ] && [ ! -f "$call.ask" ]; then
    # Hive takes it away when it closes, and when it starts.
    if [ ! -f "$call.on" ]; then echo 'Hive closed or started again. Ask for the result once more.' >&2; exit 1; fi
    sleep 1
  else
    tries=$((tries+1))
    sleep 0.2
  fi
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
  bots: {
    find: (name: string, worktreeId: string) => Harness | null
    /** Those that may work there. */
    list: (worktreeId: string) => Harness[]
  }
  terminals: {
    list: () => Promise<{ id: string; worktreeId: string; title: string; exitCode: number | null }[]>
    openCalled: (input: { worktreeId: string; agentId: AgentId; accountId: string | null; harnessId?: string; name: string; prompt: string }) => Promise<{ id: string }>
    /** False when it is in the box of the agent but was not sent. */
    message: (id: string, worktreeId: string, text: string) => Promise<boolean>
    /** One that an agent opened in that worktree. */
    called: (worktreeId: string, name: string) => CalledAgent | null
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
      const call = path.slice(0, -4)
      // It can wait for hours, and others must be able to open agents meanwhile.
      if (parts[2] === 'result') void this.reply(call, parts)
      else this.queue = this.queue.then(() => this.reply(call, parts))
    })
    this.watcher.on('error', (error) => console.error('[hive] stopped hearing agents that open agents', error))
  }

  dispose(): void {
    this.watcher?.close()
    // Nobody would answer those that wait for a result.
    for (const name of existsSync(this.dir) ? readdirSync(this.dir) : []) if (name.endsWith('.on')) rmSync(join(this.dir, name), { force: true })
  }

  private async reply(call: string, [caller = '', socket = '', ...args]: string[]): Promise<void> {
    const [end, text] = await this.answer(caller, args, socket, () => existsSync(`${call}.on`)).then(
      (text) => ['ok', text] as const,
      (error: unknown) => ['no', error instanceof Error ? error.message : String(error)] as const
    )
    // Nobody is there to read it.
    if (args[0] === 'result' && !existsSync(`${call}.on`)) return
    try {
      writeFileSync(`${call}.tmp`, `${text}\n`, { mode: 0o600 })
      renameSync(`${call}.tmp`, `${call}.${end}`)
    } catch (error) {
      console.error('[hive] could not answer an agent', error)
    }
  }

  async answer(caller: string, args: string[], socket = '', waiting = () => true): Promise<string> {
    if (!args.length || /^(-h|--help|help)$/.test(args[0]!)) return HELP
    if (args[0] === 'list') return this.list(caller)
    if (args[0] === 'tell') return this.tell(caller, args.slice(1))
    if (args[0] === 'result') return this.result(caller, parseResult(args.slice(1)), waiting)
    const botName = args[0] === 'bot' ? args[1]?.trim() : undefined
    if (args[0] === 'bot' && !botName) throw new HiveError('invalid', 'Say which bot: hive-agent bot <name> "what it has to do".')
    const open = (await this.deps.terminals.list()).filter((t) => t.exitCode === null)
    const from = open.find((t) => t.id === caller)
    if (!from) throw new HiveError('not-found', 'Hive does not know this terminal.')
    const bot = botName === undefined ? null : this.deps.bots.find(botName, from.worktreeId)
    if (botName !== undefined && !bot) {
      const known = this.deps.bots.list(from.worktreeId).map((b) => b.name)
      throw new HiveError('invalid', `There is no bot called ${botName} for this project.${known.length ? ` There are: ${known.join(', ')}.` : ''}`)
    }
    const call = bot ? { ...parseCall([bot.agentId, ...args.slice(2)]), name: bot.name } : parseCall(args)
    if (bot && call.account) throw new HiveError('invalid', 'A bot has its own account.')
    if (bot && !call.prompt) throw new HiveError('invalid', 'Say what it has to do.')
    const alive = [...this.opened].filter(([id]) => open.some((t) => t.id === id))
    this.opened = new Map(alive)
    if (alive.length >= MAX_OPEN) throw new HiveError('conflict', `Agents have ${MAX_OPEN} others open already. Close one first.`)
    // The user, or another agent, may be talking with the same bot. That is another conversation.
    if (bot && open.some((t) => t.title === bot.name && this.opened.get(t.id) === caller)) throw new HiveError('conflict', `You opened ${bot.name} already. Go on with it: hive-agent tell '${bot.name}' "more".`)
    if (!bot && call.name && open.some((t) => t.title === call.name)) throw new HiveError('conflict', `There is already a terminal called ${call.name}.`)
    let name = call.name
    for (let n = 1; !name; n++) if (!open.some((t) => t.title === `${call.agentId}-${n}`)) name = `${call.agentId}-${n}`
    const account = call.account === null ? null : await this.find(call.agentId, call.account)
    const report = call.agentId === 'claude' && !!call.prompt && canReport(socket)
    const readable = keepsAnswers(call.agentId)
    const prompt = call.prompt && readable ? `${call.prompt}\n\n${ending(report ? socket : null)}` : call.prompt
    const { id } = await this.deps.terminals.openCalled({ worktreeId: from.worktreeId, agentId: call.agentId, accountId: account?.id ?? null, name, prompt, ...(bot ? { harnessId: bot.id } : {}) })
    // After the last one it opened, so they stand in the order they came.
    const besideId = alive.filter(([, by]) => by === caller).at(-1)?.[0] ?? caller
    this.opened.set(id, caller)
    this.deps.emit('terminal.opened', { terminalId: id, worktreeId: from.worktreeId, besideId, direction: call.down ? 'column' : 'row' } satisfies HiveEvents['terminal.opened'])
    return [
      `Opened ${this.deps.nameOf(call.agentId)} as ${name}${account ? `, with the account ${account.label}` : ''}.`,
      ...(call.agentId === 'claude' ? [`Claude Code agents can message it by that name with SendMessage, once it has started.`] : []),
      ...(report ? ['It was asked to send you a summary when it is done. Show it to the user then.'] : []),
      readable ? `${report ? 'Its whole answer' : 'To wait for its answer'}: hive-agent result '${name}'` : `Hive cannot read the answers of ${this.deps.nameOf(call.agentId)}. The user sees them in its pane.`
    ].join('\n')
  }

  private async result(caller: string, { name, waitMs, full }: ResultCall, waiting: () => boolean): Promise<string> {
    const from = (await this.deps.terminals.list()).find((t) => t.id === caller)
    if (!from) throw new HiveError('not-found', 'Hive does not know this terminal.')
    const until = Date.now() + waitMs
    let ended: number | null = null
    for (;;) {
      const agent = this.deps.terminals.called(from.worktreeId, name)
      if (!agent) throw new HiveError('not-found', `No agent called ${name} was opened with hive-agent in this worktree.`)
      if (!keepsAnswers(agent.agentId)) throw new HiveError('invalid', `Hive cannot read the answers of ${this.deps.nameOf(agent.agentId)}. The user sees them in its pane.`)
      if (agent.state === 'needs-input') return `${name} is waiting for the user, who has to answer in its pane. Tell them, and ask for the result again later.`
      if (agent.state !== 'working') {
        const text = await agent.answer()
        if (text) return full ? text : shorten(text, name)
      }
      const over = agent.state === 'done' || agent.state === 'exited'
      ended = over ? (ended ?? Date.now()) : null
      if (ended !== null && Date.now() - ended >= WRITTEN_MS) throw new HiveError('not-found', `${name} ended without an answer. What happened is in its pane.`)
      if (!waiting()) return ''
      // One that just ended gets its moment, also when nobody wanted to wait.
      if (Date.now() >= until && ended === null) return agent.state === 'working' ? `${name} is still working. Ask again later, or wait longer with --wait.` : `${name} has not answered. It has not started, or the user stopped it. See its pane.`
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
    }
  }

  private async find(agentId: AgentId, asked: string): Promise<Account> {
    const own = (await this.deps.accounts()).filter((a) => a.provider === agentId)
    const found = own.filter((a) => [a.label, a.email, a.id].some((name) => name?.toLowerCase() === asked.toLowerCase()))
    if (found.length > 1) throw new HiveError('invalid', `Several accounts are called ${asked}. Rename one in Hive.`)
    if (!found[0]) throw new HiveError('not-found', own.length ? `There is no account called ${asked}. There are: ${own.map((a) => a.label).join(', ')}.` : `${this.deps.nameOf(agentId)} has no accounts in Hive.`)
    if (found[0].status === 'signed-out') throw new HiveError('signed-out', `${found[0].label} is signed out.`)
    return found[0]
  }

  private async tell(caller: string, [name = '', ...words]: string[]): Promise<string> {
    const text = words.join(' ').trim()
    if (!name || !text) throw new HiveError('invalid', 'Say to whom and what: hive-agent tell <name> "more".')
    const from = (await this.deps.terminals.list()).find((t) => t.id === caller)
    if (!from) throw new HiveError('not-found', 'Hive does not know this terminal.')
    const agent = this.deps.terminals.called(from.worktreeId, name)
    if (!agent?.id || agent.state === 'exited') throw new HiveError('not-found', `No agent called ${name} is open here. Only those opened with hive-agent can be told more.`)
    if (!(await this.deps.terminals.message(agent.id, from.worktreeId, text))) return `The message is in the pane of ${name}, but it was not sent. The user has to press Enter there.`
    return `Sent to ${name}.${keepsAnswers(agent.agentId) ? ` To wait for its answer: hive-agent result '${name}'` : ''}`
  }

  private async list(caller: string): Promise<string> {
    const accounts = await this.deps.accounts()
    const from = (await this.deps.terminals.list()).find((t) => t.id === caller)
    const bots = from ? this.deps.bots.list(from.worktreeId) : []
    const agents = (await this.deps.agents()).map((id) => {
      const own = accounts.filter((a) => a.provider === id && a.status === 'signed-in')
      return [id, ...own.map((a) => `  --account '${a.label}'${a.active ? '  (in use)' : ''}`)].join('\n')
    })
    return [agents.join('\n') || 'No agents are installed.', ...bots.map((b) => `bot '${b.name}'${b.description ? `  ${b.description}` : ''}`)].join('\n')
  }
}
