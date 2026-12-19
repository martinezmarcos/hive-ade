import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { UsageWindow } from '@shared/contract'
import { runCommand, startCommand } from '../command'
import type { Env } from '../shell-env'
import { planName, type Driver, type Tool } from './driver'
import { share, shareFolder } from './share'

const SHARED = ['settings.json', 'CLAUDE.md', 'agents', 'commands', 'hooks', 'keybindings.json', 'output-styles', 'plugins', 'projects', 'rules', 'skills', 'themes']

const run = ({ file, env, cwd }: Tool, args: string[]): Promise<{ stdout: string; failed: boolean }> =>
  new Promise((resolve) => {
    const child = runCommand(file, args, { env, cwd, timeout: 45_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 }, (error, stdout) =>
      resolve({ stdout, failed: !!error })
    )
    child.stdin?.end()
  })
const json = (text: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return null
  }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** `Dec 16, 12:50am` or `12:50am`, in local time and without a year. */
export function parseReset(text: string, now = Date.now()): number | null {
  const match = /(?:([a-z]{3})[a-z]* (\d{1,2}),? (?:at )?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text)
  if (!match) return null
  const [, month, day, hour, minute, half] = match
  const at = new Date(now)
  if (month) {
    const index = MONTHS.indexOf(month.toLowerCase())
    if (index < 0) return null
    at.setMonth(index, Number(day))
  }
  at.setHours((Number(hour) % 12) + (half!.toLowerCase() === 'pm' ? 12 : 0), Number(minute ?? 0), 0, 0)
  // Already past: the next day, or a January read in December.
  if (at.getTime() < now - 12 * 3_600_000 || (!month && at.getTime() < now)) {
    if (month) at.setFullYear(at.getFullYear() + 1)
    else at.setDate(at.getDate() + 1)
  }
  return at.getTime()
}

/** `/usage` is written for people: `Current week (all models): 80% used · … · resets Dec 16, 12pm (Zone)`. */
export function parseUsage(text: string, now = Date.now()): UsageWindow[] {
  return text.split('\n').flatMap((line) => {
    const match = /^\s*Current (session|week)(?: \(([^)]+)\))?:\s*(\d+(?:\.\d+)?)% used(.*)$/i.exec(line)
    if (!match) return []
    const [, span, scope, used, rest] = match
    const session = span!.toLowerCase() === 'session'
    const all = !scope || /^all models$/i.test(scope)
    const name = scope?.replace(/ only$/i, '')
    const reset = /resets (.+)$/i.exec(rest!)
    return [{
      id: session ? '5h' : all ? 'week' : `week-${name!.toLowerCase()}`,
      label: session ? '5h' : all ? 'Week' : `Week (${name})`,
      usedPercent: Math.min(100, Number(used)),
      resetsAt: reset ? parseReset(reset[1]!, now) : null
    }]
  })
}

type Meter = { kind?: string; percent?: number; percent_precise?: number; resets_at?: string | null; scope?: unknown }
type Limits = { limits?: Meter[] | null }

/** A scope names a model or a surface, each with the label the server chose. */
const scopeName = (scope: unknown): string | null => {
  if (!scope || typeof scope !== 'object') return null
  const { display_name: name, ...rest } = scope as Record<string, unknown>
  return typeof name === 'string' ? name : (Object.values(rest).map(scopeName).find(Boolean) ?? null)
}

export function readMeters({ limits }: Limits): UsageWindow[] {
  return (limits ?? []).flatMap(({ kind = '', percent, percent_precise, resets_at, scope }) => {
    const used = percent_precise ?? percent
    const name = scopeName(scope)
    const session = kind === 'session'
    if (typeof used !== 'number' || (!session && kind !== 'weekly_all' && !name)) return []
    const at = resets_at ? Date.parse(resets_at) : NaN
    return [{
      id: session ? '5h' : kind === 'weekly_all' ? 'week' : `week-${name!.toLowerCase()}`,
      label: session ? '5h' : kind === 'weekly_all' ? 'Week' : `Week (${name})`,
      usedPercent: Math.min(100, Math.max(0, used)),
      resetsAt: Number.isNaN(at) ? null : at
    }]
  })
}

const BARE = ['--no-session-persistence', '--setting-sources', '', '--strict-mcp-config']

/** Asks the way the Agent SDK does, with no message, so no model runs. Null when this version does not answer it. */
function askUsage({ file, env, cwd }: Tool): Promise<{ rate_limits_available?: boolean; rate_limits?: Limits | null } | null> {
  return new Promise((resolve) => {
    const child = startCommand(file, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...BARE], { env, cwd, stdio: ['pipe', 'pipe', 'ignore'] })
    const finish = (value: Parameters<typeof resolve>[0]) => {
      clearTimeout(timer)
      child.kill()
      resolve(value)
    }
    const timer = setTimeout(() => finish(null), 20_000)
    let pending = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (pending + chunk).split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        const message = json(line) as { type?: string; response?: { subtype?: string; response?: object } } | null
        if (message?.type === 'control_response') finish(message.response?.subtype === 'success' ? (message.response.response ?? null) : null)
      }
    })
    child.once('error', () => finish(null))
    child.once('close', () => finish(null))
    child.stdin.on('error', () => {})
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage', skip_behaviors: true } })}\n`)
  })
}

const usual = (env: Env): string => env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] ?? homedir(), '.claude')

export const claude: Driver = {
  folderVariable: 'CLAUDE_CONFIG_DIR',
  home: '.claude',

  prepare(folder, env) {
    const own = env['CLAUDE_CONFIG_DIR']
    const from = usual(env)
    // Conversations are shared, which is what lets one go on under another account.
    mkdirSync(join(from, 'projects'), { recursive: true })
    share(from, folder, SHARED)
    this.connect!(folder, env)
    let before: Record<string, unknown> | null = null
    try {
      before = json(readFileSync(own ? join(own, '.claude.json') : `${from}.json`, 'utf8'))
    } catch {
      // A first run has none.
    }
    const start = { hasCompletedOnboarding: true, ...(before?.['mcpServers'] ? { mcpServers: before['mcpServers'] } : {}) }
    writeFileSync(join(folder, '.claude.json'), JSON.stringify(start), { mode: 0o600 })
  },

  // Claude Code lists here the sessions that run, and looks here for the ones it can message.
  connect: (folder, env) => shareFolder(usual(env), folder, 'sessions'),

  async identity(tool) {
    const { stdout } = await run(tool, ['auth', 'status'])
    const status = json(stdout)
    if (!status) throw new Error('Claude Code did not say who is signed in. Update it and try again.')
    if (!status['loggedIn']) return null
    const email = status['email']
    const workspace = status['orgId']
    return { email: typeof email === 'string' ? email : null, plan: planName(status['subscriptionType']), workspace: typeof workspace === 'string' ? workspace : null }
  },

  async usage(tool) {
    const reading = await askUsage(tool)
    const meters = readMeters(reading?.rate_limits ?? {})
    if (meters.length) return { status: 'ok', windows: meters, message: null }
    if (reading?.rate_limits_available === false) return { status: 'unavailable', windows: [], message: 'This login has no plan limits.' }
    // Older versions only have the text meant for people. It is a local command: it answers without a model, so reading usage does not use any.
    const { stdout } = await run(tool, ['-p', '/usage', '--output-format', 'json', ...BARE])
    const answer = json(stdout)
    const text = typeof answer?.['result'] === 'string' ? answer['result'] : ''
    const windows = parseUsage(text)
    if (windows.length) return { status: 'ok', windows, message: null }
    if (answer && !answer['is_error'] && /api|billing|cost/i.test(text)) return { status: 'unavailable', windows: [], message: 'This login has no plan limits.' }
    return { status: 'error', windows: [], message: 'Claude Code did not report its limits.' }
  },

  signIn({ file, env, cwd }, on) {
    const child = startCommand(file, ['auth', 'login', '--claudeai'], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    let seen = ''
    let announced = false
    const read = (chunk: Buffer) => {
      seen = (seen + chunk.toString()).slice(-20_000)
      const url = /https:\/\/[^\s\x07\x1b]+(?=[\s\x07\x1b])/.exec(seen)?.[0]
      if (!url || announced) return
      announced = true
      // It has opened the browser by itself already.
      on({ phase: 'waiting-browser', url, code: null })
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    const done = new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code) => (code === 0 ? resolve() : reject(new Error('Claude Code could not sign in.'))))
    })
    return { done, cancel: () => void child.kill() }
  },

  signOut: async (tool) => void (await run(tool, ['auth', 'logout']))
}
