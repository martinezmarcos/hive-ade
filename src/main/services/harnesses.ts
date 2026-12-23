import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { HiveError, MAX_INSTRUCTIONS, type Harness, type HiveApi } from '@shared/contract'
import { SUBAGENTS_RUNNING, type HarnessSettings } from './agent-signals'
import type { Emit } from './events'
import type { JsonFile } from './json-file'
import type { Env } from './shell-env'

const input = z.object({
  name: z.string().trim().min(1).max(60), description: z.string().trim().max(200), instructions: z.string().trim().min(1).max(MAX_INSTRUCTIONS),
  // It becomes an argument, where a leading dash would be a flag.
  model: z.string().trim().regex(/^[\w@][\w.:@/[\]-]{0,99}$/).nullable(),
  canEdit: z.boolean(), projectId: z.string().min(1).nullable(), checks: z.string().trim().max(4000), retries: z.number().int().min(0).max(5)
})
const harness = input.extend({ id: z.string().min(1).max(200) })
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
  echo '{"systemMessage":"The checks of this harness do not pass."}'
  exit 0
fi
echo $((tries+1)) > "$state.tries"
say working
{
  echo "The checks of this harness failed with exit code $code. Fix the cause, without weakening the checks. If you cannot, say why."
  printf '%s\\n' "$output" | tail -c 6000
} >&2
exit 2
`

const quote = (path: string): string => `'${path.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`

type Deps = {
  store: JsonFile<Harness[]>
  /** For the script, and what it remembers of each terminal. */
  dir: string
  emit: Emit
  hasProject: (id: string) => boolean
  inUse: (id: string) => boolean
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

  launch(id: string, terminalId: string): { args: string[]; env: Env; settings: HarnessSettings } {
    const found = this.find(id)
    // Without it, one that must not edit would come back able to.
    if (!found) throw new HiveError('not-found', 'The harness of this terminal no longer exists.')
    const { name, instructions, model, canEdit, checks, retries } = found
    const about = [
      `The user started you in Hive with a role of their own, "${name}". Its instructions:`,
      instructions,
      ...(checks ? [`When you end a turn that changed files, Hive runs these commands and gives you back what fails, so there is no need to run them all yourself before that:\n${checks}`] : [])
    ].join('\n\n')
    return {
      args: ['--append-system-prompt', about, ...(model ? ['--model', model] : [])],
      env: checks ? { HIVE_HARNESS_STATE: join(this.deps.dir, terminalId), HIVE_HARNESS_CHECKS: checks.replaceAll('\r\n', '\n'), HIVE_HARNESS_RETRIES: String(retries) } : {},
      settings: {
        start: checks ? `sh ${quote(this.script)} start` : null, stop: checks ? `sh ${quote(this.script)} stop` : null,
        // A rule and not a flag: it also holds with full access.
        deny: canEdit ? [] : ['Edit', 'Write', 'NotebookEdit']
      }
    }
  }

  forget(terminalId: string): void {
    for (const name of readdirSync(this.deps.dir)) if (name.startsWith(`${terminalId}.`)) rmSync(join(this.deps.dir, name), { force: true })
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
        const field = parsed.error.issues[0]?.path[0]
        throw new HiveError('invalid', field === 'model' ? 'That is not the name of a model.' : field === 'instructions' && value?.instructions?.trim() ? `The instructions can have up to ${MAX_INSTRUCTIONS} characters.` : 'Give it a name and instructions.')
      }
      const { projectId } = parsed.data
      const before = id === null ? null : this.find(id)
      if (id !== null && !before) throw new HiveError('not-found', 'That harness no longer exists.')
      if (projectId && projectId !== before?.projectId && !this.deps.hasProject(projectId)) throw new HiveError('not-found', 'That project is no longer in Hive.')
      const saved: Harness = { ...parsed.data, id: id ?? `h-${randomUUID()}` }
      this.set(before ? this.deps.store.value.map((h) => (h.id === id ? saved : h)) : [...this.deps.store.value, saved])
      return saved
    },
    remove: async (id) => {
      if (!this.find(id)) throw new HiveError('not-found', 'That harness no longer exists.')
      if (this.deps.inUse(id)) throw new HiveError('conflict', 'An open terminal works with this harness. Close it first.')
      this.set(this.deps.store.value.filter((h) => h.id !== id))
    }
  }
}
