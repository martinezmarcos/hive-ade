import { mkdirSync, readFileSync, rmSync, watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import type { AgentId, HarnessChecks } from '@shared/contract'
import type { Env } from './shell-env'

/** `ready` is no state of a turn: the agent is past its first questions, such as whether to trust the folder. */
type State = 'ready' | 'working' | 'needs-input' | 'done'
export type Signal = { terminalId: string; state: State; sessionId: string | null; checks: HarnessChecks | null }

const CHECKS = new Set<string>(['running', 'passed', 'failed'] satisfies HarnessChecks[])
/** A whole test suite and a build have to fit. */
const CHECKS_TIMEOUT_S = 30 * 60
const STATES = new Set<string>(['ready', 'working', 'needs-input', 'done'] satisfies State[])

/**
 * For `grep`, on what Claude Code gives a `Stop` hook. It ends its turn while subagents go on in the background, and
 * begins another when they are done. Other work, such as a server it left running, may never end, so it does not count.
 */
export const SUBAGENTS_RUNNING = '"background_tasks": *\\[.*"type": *"subagent"'

/**
 * Writes the state and the conversation id to the terminal's own file. A file, because the agent
 * outlives Hive and what it said meanwhile has to be there on the next start.
 */
const report = (state: State) => ({
  hooks: [{
    type: 'command', timeout: 5,
    command: `[ -z "$HIVE_SIGNAL_FILE" ] || printf '%s %s' ${state} "$(grep -o '"session_id":"[^"]*"' | head -n 1 | cut -d '"' -f 4)" > "$HIVE_SIGNAL_FILE"`
  }]
})

const reportStop = {
  hooks: [{
    type: 'command', timeout: 5,
    command: `[ -z "$HIVE_SIGNAL_FILE" ] || { input=$(cat); state=done; if printf '%s' "$input" | grep -q '${SUBAGENTS_RUNNING}'; then state=working; fi; printf '%s %s' "$state" "$(printf '%s' "$input" | grep -o '"session_id":"[^"]*"' | head -n 1 | cut -d '"' -f 4)" > "$HIVE_SIGNAL_FILE"; }`
  }]
}

/** Added to the user's own hooks for this one session. Nothing is written to their settings. */
const CLAUDE_HOOKS = {
  // What it prints here, Claude reads.
  SessionStart: [{ hooks: [{ type: 'command', timeout: 5, command: `command -v hive-agent >/dev/null 2>&1 && echo 'You run in a terminal of Hive. When the user wants other agents to work with you, or on another account, open them and get their results with the hive-agent command. Run hive-agent help first.' || true` }] }, { matcher: 'startup|resume|clear', ...report('ready') }],
  UserPromptSubmit: [report('working')],
  PreToolUse: [{ matcher: 'AskUserQuestion|ExitPlanMode', ...report('needs-input') }],
  PermissionRequest: [report('needs-input')],
  PostToolUse: [report('working')],
  PostToolUseFailure: [report('working')],
  Stop: [reportStop],
  StopFailure: [report('done')]
}
/** What a harness adds. Its `stop` says the turn is done in place of the usual hook, because the turn may go on. */
export type HarnessSettings = {
  start: string | null; stop: string | null; deny: string[]; allow: string[]
  /** When one of these subagents ends, before its answer reaches the lead. */
  members: { stop: string; names: string[] } | null
}
const command = (line: string, timeout: number) => ({ hooks: [{ type: 'command', timeout, command: line }] })
const claudeSettings = (harness?: HarnessSettings): string => JSON.stringify({
  hooks: {
    ...CLAUDE_HOOKS,
    ...(harness?.start && { SessionStart: [...CLAUDE_HOOKS.SessionStart, command(harness.start, 60)] }),
    ...(harness?.stop && { Stop: [command(harness.stop, CHECKS_TIMEOUT_S)] }),
    ...(harness?.members && { SubagentStop: [{ matcher: harness.members.names.join('|'), ...command(harness.members.stop, CHECKS_TIMEOUT_S) }] })
  },
  ...((harness?.deny.length || harness?.allow.length) && { permissions: { ...(harness.deny.length && { deny: harness.deny }), ...(harness.allow.length && { allow: harness.allow }) } })
})

/** Codex says these through the terminal. Any other notice is the end of a turn. */
const CODEX_ASKS = /^(approval requested|codex wants|question|plan mode|.{0,40}(needs|requires) (your )?(approval|input))/i

/** What agents say about themselves: hooks in Claude Code, terminal notifications in Codex. */
export class AgentSignals {
  private watcher: FSWatcher | null = null
  private last = new Map<string, string>()

  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  }

  covers = (id: AgentId): boolean => id === 'claude' || id === 'codex'

  /** Whether it says when it has started. */
  announces = (id: AgentId): boolean => id === 'claude'

  args(id: AgentId, harness?: HarnessSettings): string[] {
    if (id === 'claude') return ['--settings', claudeSettings(harness)]
    if (id === 'codex') return ['-c', 'tui.notifications=true', '-c', 'tui.notification_method="osc9"', '-c', 'tui.notification_condition="always"']
    return []
  }

  env = (terminalId: string): Env => ({ HIVE_SIGNAL_FILE: join(this.dir, terminalId) })

  fromNotice = (id: AgentId, text: string): 'needs-input' | 'done' | null => (id !== 'codex' ? null : CODEX_ASKS.test(text.trim()) ? 'needs-input' : 'done')

  watch(terminalIds: string[], onSignal: (signal: Signal) => void): void {
    const read = (terminalId: string) => {
      let text: string
      try {
        text = readFileSync(join(this.dir, terminalId), 'utf8')
      } catch {
        return
      }
      const [state = '', session = '', checks = ''] = text.split(' ')
      // One write raises several events, and a file is empty for a moment while it is written.
      if (!STATES.has(state)) return
      if (this.last.get(terminalId) === text && state !== 'working' && state !== 'ready') return
      this.last.set(terminalId, text)
      onSignal({ terminalId, state: state as State, sessionId: /^[\w-]{8,64}$/.test(session) ? session : null, checks: CHECKS.has(checks) ? checks as HarnessChecks : null })
    }
    this.watcher = watch(this.dir, (_event, name) => name && read(name))
    this.watcher.on('error', (error) => console.error('[hive] stopped watching agents', error))
    terminalIds.forEach(read)
  }

  forget(terminalId: string): void {
    this.last.delete(terminalId)
    rmSync(join(this.dir, terminalId), { force: true })
  }

  dispose(): void {
    this.watcher?.close()
  }
}
