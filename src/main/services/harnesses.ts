import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { BOT_AGENTS, BOT_PIECES, faceFor, HiveError, MAX_CHECKS, MAX_DESCRIPTION, MAX_HARNESS_NAME, MAX_INSTRUCTIONS, MAX_MEMBERS, MAX_MEMBER_INSTRUCTIONS, MAX_MEMBER_NAME, type BotAgent, type HarnessMember, type Harness, type HiveApi } from '@shared/contract'
import { SUBAGENTS_RUNNING, type HarnessSettings } from './agent-signals'
import type { Emit } from './events'
import type { JsonFile } from './json-file'
import type { Env } from './shell-env'

// It becomes an argument, where a leading dash would be a flag.
const model = z.string().trim().regex(/^[\w@][\w.:@/[\]-]{0,99}$/).nullable()
/** How the lead calls a member. */
export const callName = (name: string): string => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const member = z.object({
  // Saved before bots could join a team, it has none.
  botId: z.string().min(1).max(200).nullable().default(null),
  name: z.string().trim().min(1).max(MAX_MEMBER_NAME).refine((name) => callName(name) !== ''), description: z.string().trim().min(1).max(MAX_DESCRIPTION),
  instructions: z.string().trim().max(MAX_MEMBER_INSTRUCTIONS), model, canEdit: z.boolean()
}).refine((one) => one.botId !== null || one.instructions !== '', { path: ['instructions'] })
const face = z.object({ piece: z.enum(BOT_PIECES), color: z.string().regex(/^#[\da-f]{6}$/i) })
const input = z.object({
  face,
  // Saved before there were bots of Codex, it is Claude Code.
  agentId: z.enum(BOT_AGENTS).default('claude'),
  name: z.string().trim().min(1).max(MAX_HARNESS_NAME), description: z.string().trim().max(MAX_DESCRIPTION), instructions: z.string().trim().min(1).max(MAX_INSTRUCTIONS),
  // Saved before it could be chosen, it has none.
  model, accountId: z.string().min(1).max(200).nullable().default(null),
  // Saved before it could be chosen, it has them.
  canEdit: z.boolean(), connectors: z.boolean().default(true), projectId: z.string().min(1).nullable(), checks: z.string().trim().max(MAX_CHECKS), retries: z.number().int().min(0).max(5),
  // Saved before there were teams, it has none.
  members: z.array(member).max(MAX_MEMBERS).refine((all) => new Set(all.map((one) => callName(one.name))).size === all.length, 'Two members have the same name.').default([])
})
const known = z.string().min(1).max(200)
// Saved before there were faces, it gets one of its own.
const harness = z.looseObject({ id: known }).transform((item) => ({ ...item, face: face.safeParse(item['face']).data ?? faceFor(item.id) })).pipe(input.extend({ id: known }))
/** Drops broken entries one by one, so a single bad record never takes the rest with it. */
export const parseHarnesses = (raw: unknown): Harness[] =>
  z.array(z.unknown()).catch([]).parse(raw).flatMap((item) => harness.safeParse(item).data ?? [])

/**
 * Runs when Claude Code wants to end a turn, and sends it back while the checks fail. In a shell, because
 * agents outlive Hive. Claude Code brings its own shell on Windows.
 *
 * Checks only run when the files are not as they were at the last check, so a plain answer costs nothing.
 * Without Git there is no telling, and they always run.
 */
const SCRIPT = `# Written by Hive each time it starts.
state=$HIVE_HARNESS_STATE
[ -n "$state" ] || exit 0
input=$(cat)
session=$(printf '%s' "$input" | grep -o '"session_id": *"[^"]*"' | head -n 1 | cut -d '"' -f 4)
say() { [ -z "$HIVE_SIGNAL_FILE" ] || printf '%s %s %s' "$1" "$session" "$2" > "$HIVE_SIGNAL_FILE"; }
cd "\${CLAUDE_PROJECT_DIR:-.}" || exit 0

files() {
  index=$(git rev-parse --git-path index 2>/dev/null) || return 0
  rm -f "$state.index"
  # With its time, or Git could miss a file that changed right after the index was written.
  cp -p "$index" "$state.index" 2>/dev/null
  GIT_INDEX_FILE="$state.index" git add -A . >/dev/null 2>&1 && GIT_INDEX_FILE="$state.index" git write-tree 2>/dev/null
  rm -f "$state.index"
}

if [ "$1" = start ]; then
  # A conversation that goes on keeps what was not checked yet.
  [ -f "$state.files" ] || files > "$state.files"
  exit 0
fi

if [ "$1" = member ]; then
  # Only a pass is remembered: what a member could not fix is for the turn of the lead to face.
  tries=0
  if printf '%s' "$input" | grep -q '"stop_hook_active": *true'; then tries=$(cat "$state.member" 2>/dev/null || echo 0); fi
  now=$(files)
  if [ -n "$now" ] && [ "$now" = "$(cat "$state.files" 2>/dev/null)" ]; then exit 0; fi
  say working running
  output=$(sh -ec "$HIVE_HARNESS_CHECKS" 2>&1 </dev/null)
  code=$?
  say working
  if [ $code -eq 0 ]; then files > "$state.files"; exit 0; fi
  if [ "$tries" -ge "$HIVE_HARNESS_RETRIES" ]; then echo 0 > "$state.member"; exit 0; fi
  echo $((tries+1)) > "$state.member"
  {
    echo "The checks of this team failed with exit code $code. Fix the cause, without weakening the checks. If you cannot, say why."
    printf '%s\\n' "$output" | tail -c 6000
  } >&2
  exit 2
fi

# They may be in the middle of a change. The turn after them is checked.
if printf '%s' "$input" | grep -q '${SUBAGENTS_RUNNING}'; then say working; exit 0; fi

tries=0
if printf '%s' "$input" | grep -q '"stop_hook_active": *true'; then tries=$(cat "$state.tries" 2>/dev/null || echo 0); fi
if [ "$tries" -eq 0 ]; then
  now=$(files)
  if [ -n "$now" ] && [ "$now" = "$(cat "$state.files" 2>/dev/null)" ]; then say done; exit 0; fi
fi

say working running
output=$(sh -ec "$HIVE_HARNESS_CHECKS" 2>&1 </dev/null)
code=$?
# After them, because a check may format files.
files > "$state.files"
if [ $code -eq 0 ]; then
  echo 0 > "$state.tries"
  say done passed
  exit 0
fi
if [ "$tries" -ge "$HIVE_HARNESS_RETRIES" ]; then
  echo 0 > "$state.tries"
  say done failed
  echo '{"systemMessage":"The checks of this bot do not pass."}'
  exit 0
fi
echo $((tries+1)) > "$state.tries"
say working
{
  echo "The checks of this bot failed with exit code $code. Fix the cause, without weakening the checks. If you cannot, say why."
  printf '%s\\n' "$output" | tail -c 6000
} >&2
exit 2
`

/** `apart`: it needs a process of its own, so the lead calls it with `hive-agent`. */
type Mate = HarnessMember & { apart: boolean }

/** The same for every team, so that instructions only have to say what each one is for. */
const leading = (members: Mate[]): string => `You lead a team. Its members:
${members.map((one) => `- ${one.apart ? `'${one.name}' (in its own pane${one.canEdit ? ', edits files' : ''})` : `${callName(one.name)}${one.canEdit ? ' (edits files)' : ''}`}: ${one.description}`).join('\n')}
${members.some((one) => !one.apart) ? '\nCall them with the Agent tool.' : ''}${members.some((one) => one.apart) ? `
Those in their own pane are other agents, that you call with commands:
- hive-agent bot '<name>' 'what it has to do' opens it.
- hive-agent result '<name>' --wait 60 waits until it is done and prints its answer. Run it in the background and go on.
- hive-agent tell '<name>' 'more' goes on with one that is open. Then ask for its result again.` : ''}

How the team works:
- You are in charge, and you can do everything yourself. Do small things alone: each call costs time and tokens.
- A member does not see this conversation. Give it the goal, the files, the limits and what to give back. Give a reviewer the request and the diff, not your opinion of them.
- Those that only read can work at the same time. Only one edits at a time, you included, and nobody reviews files while they change.
- When a member already knows the work, go on with it instead of calling a new one.
- Check what they say before you rely on it. After two rounds of fixes, stop and tell the user what is left.`
const ENDING = 'You are a member of a team. Its lead reads only your last message: up to 30 lines with what you did or found, the files, what you ran, and what is still open.'

const quote = (path: string): string => `'${path.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`

/** What is too long is said by its name, or the user would look for something missing. */
const TOO_LONG: Record<string, string> = {
  name: `The name can have up to ${MAX_HARNESS_NAME} characters.`,
  description: `The description can have up to ${MAX_DESCRIPTION} characters.`,
  instructions: `The instructions can have up to ${MAX_INSTRUCTIONS} characters.`,
  checks: `The checks can have up to ${MAX_CHECKS} characters.`
}

const EDITING = ['Edit', 'Write', 'NotebookEdit']

type Deps = {
  store: JsonFile<Harness[]>
  /** For the script, and what it remembers of each terminal. */
  dir: string
  emit: Emit
  hasProject: (id: string) => boolean
  hasAccount: (agentId: BotAgent, id: string) => boolean
  inUse: (id: string) => boolean
  /** The login that an agent runs with when nothing else is asked. */
  activeAccount: (agentId: BotAgent) => string | null
  models: HiveApi['harnesses']['models']
  open: HiveApi['harnesses']['open']
  removed: (id: string) => void
}

/** Roles for Claude Code. It stays the user's own CLI: a harness is only how it is started. */
export class Harnesses {
  private readonly script: string

  constructor(private readonly deps: Deps) {
    mkdirSync(deps.dir, { recursive: true, mode: 0o700 })
    this.script = join(deps.dir, 'checks.sh')
    writeFileSync(this.script, SCRIPT, { mode: 0o600 })
  }

  find = (id: string): Harness | null => this.deps.store.value.find((h) => h.id === id) ?? null

  /** Members as they are now. Those with another login, of another agent, or with too much to say for a command line go apart. */
  private team({ accountId, members }: Harness, running: string | null): Mate[] {
    const active = this.deps.activeAccount('claude')
    const own = running ?? accountId ?? active
    const names = new Set<string>()
    return members.map((one) => {
      const bot = one.botId === null ? null : this.find(one.botId)
      const { name, instructions, model, canEdit } = bot ?? one
      // Two bots may have been given the same name since.
      let called = name
      for (let n = 2; names.has(callName(called)); n++) called = `${name} ${n}`
      names.add(callName(called))
      const apart = !!bot && (bot.agentId !== 'claude' || (bot.accountId ?? active) !== own || instructions.length > MAX_MEMBER_INSTRUCTIONS)
      return { ...one, name: apart ? name : called, instructions, model, canEdit, apart }
    })
  }

  /** A bot by its name, as an agent writes it. Teams are not called: their lead would call others in turn. */
  byName(name: string, projectId: string): Harness | null {
    const fits = this.deps.store.value.filter((h) => !h.members.length && (h.projectId === null || h.projectId === projectId))
    return fits.find((h) => h.name.toLowerCase() === name.trim().toLowerCase()) ?? fits.find((h) => callName(h.name) === callName(name)) ?? null
  }
  callable = (projectId: string): Harness[] => this.deps.store.value.filter((h) => !h.members.length && (h.projectId === null || h.projectId === projectId))

  /** `accountId`: the login its terminal runs with. */
  launch(id: string, terminalId: string, accountId: string | null = null): { args: string[]; env: Env; settings: HarnessSettings; readOnly: boolean } {
    const found = this.find(id)
    // Without it, one that must not edit would come back able to.
    if (!found) throw new HiveError('not-found', 'The bot of this terminal no longer exists.')
    const { name, agentId, instructions, model, canEdit, connectors, checks, retries } = found
    const mates = this.team(found, accountId)
    const members = mates.filter((one) => !one.apart)
    const about = [
      `The user started you in Hive with a role of their own, "${name}". Its instructions:`,
      instructions,
      ...(mates.length ? [leading(mates)] : []),
      ...(connectors ? [] : ['You start without the MCP servers of the user. If the task needs one, tell them to turn on "Use my connectors" in this bot, under Bots in Hive.']),
      ...(checks ? [`When you end a turn that changed files, Hive runs these commands and gives you back what fails, so there is no need to run them all yourself before that:\n${checks}`] : [])
    ].join('\n\n')
    if (agentId === 'codex') return {
      // A text in JSON is one in TOML too.
      args: ['-c', `developer_instructions=${JSON.stringify(about)}`, ...(model ? ['--model', model] : []), ...(canEdit ? [] : ['--sandbox', 'read-only'])],
      env: {}, settings: { start: null, stop: null, deny: [], allow: [], members: null }, readOnly: !canEdit
    }
    if (agentId === 'opencode') {
      // A file, because as the prompt of an agent it would replace the one of OpenCode.
      const role = join(this.deps.dir, `${terminalId}.md`)
      writeFileSync(role, about, { mode: 0o600 })
      const permissions = [{ action: 'edit', resource: '*', effect: 'deny' }]
      const config = {
        instructions: [role], ...(model && { model }),
        // The last rule wins, and those of an agent come after the general ones. A project may allow editing in both.
        ...(!canEdit && { permissions, agents: { build: { permissions } } })
      }
      // Its background server is one for all, and would not read what is only for this terminal.
      return { args: ['--standalone'], env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) }, settings: { start: null, stop: null, deny: [], allow: [], members: null }, readOnly: !canEdit }
    }
    const editors = canEdit ? members.filter((one) => one.canEdit).map((one) => callName(one.name)) : []
    const team = Object.fromEntries(members.map((one) => [callName(one.name), {
      description: one.description, prompt: `${one.instructions}\n\n${ENDING}`, ...(one.model && { model: one.model }),
      // They do not call others: only the lead knows who is at work.
      disallowedTools: ['Agent', 'Task', ...(one.canEdit ? [] : EDITING)]
    }]))
    return {
      args: [...(members.length ? ['--agents', JSON.stringify(team)] : []), '--append-system-prompt', about, ...(model ? ['--model', model] : []), ...(connectors ? [] : ['--strict-mcp-config'])],
      env: checks ? { HIVE_HARNESS_STATE: join(this.deps.dir, terminalId), HIVE_HARNESS_CHECKS: checks.replaceAll('\r\n', '\n'), HIVE_HARNESS_RETRIES: String(retries) } : {},
      settings: {
        start: checks ? `sh ${quote(this.script)} start` : null, stop: checks ? `sh ${quote(this.script)} stop` : null,
        // A rule and not a flag: it also holds with full access.
        deny: canEdit ? [] : EDITING,
        // The user put them in the team, so calling them is not asked again.
        allow: mates.some((one) => one.apart) ? ['bot', 'result', 'tell'].map((word) => `Bash(hive-agent ${word} *)`) : [],
        members: checks && editors.length ? { stop: `sh ${quote(this.script)} member`, names: editors } : null
      },
      readOnly: !canEdit
    }
  }

  forget(terminalId: string): void {
    for (const name of readdirSync(this.deps.dir)) if (name.startsWith(`${terminalId}.`)) rmSync(join(this.deps.dir, name), { force: true })
  }

  private teamOf = (id: string | null): Harness | undefined => id === null ? undefined : this.deps.store.value.find((h) => h.members.some((one) => one.botId === id))

  /** What a bot says of itself is not kept in the team, or it would get old there. */
  private linked(one: HarnessMember, teamId: string | null, projectId: string | null): HarnessMember {
    if (one.botId === null) return one
    const bot = this.find(one.botId)
    if (!bot || bot.id === teamId) throw new HiveError('invalid', `The bot of ${one.name} no longer exists. Take it out of the team.`)
    if (bot.members.length) throw new HiveError('invalid', `${bot.name} is a team, and a team cannot join another one.`)
    if (bot.projectId !== null && bot.projectId !== projectId) throw new HiveError('invalid', `${bot.name} is for another project.`)
    return { botId: bot.id, name: bot.name.slice(0, MAX_MEMBER_NAME), description: one.description, instructions: '', model: null, canEdit: bot.canEdit }
  }

  private set(harnesses: Harness[]): void {
    this.deps.store.set(harnesses)
    this.deps.emit('harnesses.changed', harnesses)
  }

  readonly api: HiveApi['harnesses'] = {
    list: async () => this.deps.store.value,
    save: async (id, value) => {
      const parsed = input.safeParse(value)
      if (!parsed.success) {
        const [issue] = parsed.error.issues
        const [field, , part] = issue?.path ?? []
        if (field === 'members') throw new HiveError('invalid', issue!.code === 'too_big' && !part ? `A team can have up to ${MAX_MEMBERS} members.` : issue!.code === 'custom' && !part ? issue!.message
          : part === 'model' ? 'That is not the name of a model.' : part === 'instructions' && issue!.code === 'too_big' ? `The instructions of a member can have up to ${MAX_MEMBER_INSTRUCTIONS} characters.` : 'Give each member a name, what it is for, and instructions.')
        throw new HiveError('invalid', field === 'model' ? 'That is not the name of a model.' : issue?.code === 'too_big' && TOO_LONG[String(field)] || 'Give it a name and instructions.')
      }
      const { projectId, accountId } = parsed.data
      const before = id === null ? null : this.find(id)
      if (id !== null && !before) throw new HiveError('not-found', 'That bot no longer exists.')
      if (projectId && projectId !== before?.projectId && !this.deps.hasProject(projectId)) throw new HiveError('not-found', 'That project is no longer in Hive.')
      const { agentId } = parsed.data
      if (accountId && (accountId !== before?.accountId || agentId !== before.agentId) && !this.deps.hasAccount(agentId, accountId)) throw new HiveError('not-found', 'That account is no longer here.')
      const only = agentId === 'claude' ? {} : { ...(agentId === 'codex' && { model: null }), checks: '', connectors: true }
      const saved: Harness = { ...parsed.data, ...only, members: parsed.data.members.map((one) => this.linked(one, id, projectId)), id: id ?? `h-${randomUUID()}` }
      if (saved.members.length && agentId !== 'claude') throw new HiveError('invalid', 'Only Claude Code can lead a team.')
      if (saved.members.length && this.teamOf(id)) throw new HiveError('invalid', `${saved.name} is in the team ${this.teamOf(id)!.name}, so it cannot lead another one.`)
      if (new Set(saved.members.map((one) => callName(one.name))).size !== saved.members.length) throw new HiveError('invalid', 'Two members have the same name.')
      this.set(before ? this.deps.store.value.map((h) => (h.id === id ? saved : h)) : [...this.deps.store.value, saved])
      return saved
    },
    remove: async (id) => {
      if (!this.find(id)) throw new HiveError('not-found', 'That bot no longer exists.')
      if (this.deps.inUse(id)) throw new HiveError('conflict', 'This bot has an open terminal. Close it first.')
      const team = this.teamOf(id)
      if (team) throw new HiveError('conflict', `This bot is in the team ${team.name}. Take it out first.`)
      this.set(this.deps.store.value.filter((h) => h.id !== id))
      this.deps.removed(id)
    },
    models: (agentId, accountId) => this.deps.models(agentId, accountId),
    open: async (id, worktreeId) => {
      if (!this.find(id)) throw new HiveError('not-found', 'That bot no longer exists.')
      return this.deps.open(id, worktreeId)
    }
  }
}
