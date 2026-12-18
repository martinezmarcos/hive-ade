import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { UsageWindow } from '@shared/contract'
import { startCommand } from '../command'
import { planName, type Driver, type Tool } from './driver'
import { share } from './share'

const SHARED = ['config.toml', 'AGENTS.md', 'hooks.json', 'prompts', 'rules', 'sessions', 'skills']
const CALL_TIMEOUT_MS = 30_000

type Message = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } }
type Server = {
  call<T>(method: string, params?: unknown): Promise<T>
  on(method: string, listener: (params: Record<string, unknown>) => void): void
  closed: Promise<never>
  close(): void
}

/** `codex app-server`: JSON messages, one per line. */
async function connect({ file, env, cwd }: Tool): Promise<Server> {
  const child = startCommand(file, ['app-server'], { env, cwd, stdio: ['pipe', 'pipe', 'ignore'] })
  const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()
  const listeners = new Map<string, (params: Record<string, unknown>) => void>()
  let next = 1
  let pending = ''
  const closed = new Promise<never>((_, reject) => {
    const fail = () => {
      const error = new Error('Codex closed before it answered.')
      for (const { reject: refuse, timer } of waiting.values()) (clearTimeout(timer), refuse(error))
      waiting.clear()
      reject(error)
    }
    child.once('error', fail)
    child.once('close', fail)
  })
  closed.catch(() => {})
  child.stdin.on('error', () => {})
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = (pending + chunk).split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) {
      let message: Message
      try {
        message = JSON.parse(line) as Message
      } catch {
        continue
      }
      if (message.method) listeners.get(message.method)?.(message.params ?? {})
      const call = message.method || message.id === undefined ? undefined : waiting.get(message.id)
      if (!call) continue
      waiting.delete(message.id!)
      clearTimeout(call.timer)
      if (message.error) call.reject(new Error(message.error.message ?? 'Codex refused.'))
      else call.resolve(message.result as never)
    }
  })
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`)
  const server: Server = {
    call: <T,>(method: string, params: unknown = {}) =>
      new Promise<T>((resolve, reject) => {
        const id = next++
        const timer = setTimeout(() => {
          waiting.delete(id)
          reject(new Error('Codex took too long to answer.'))
        }, CALL_TIMEOUT_MS)
        waiting.set(id, { resolve, reject, timer })
        send({ id, method, params })
      }),
    on: (method, listener) => void listeners.set(method, listener),
    closed,
    close: () => void child.kill()
  }
  try {
    await server.call('initialize', { clientInfo: { name: 'hive', title: 'Hive', version: '1' } })
  } catch (error) {
    server.close()
    throw error
  }
  send({ method: 'initialized' })
  return server
}

async function ask<T>(tool: Tool, method: string, params?: unknown): Promise<T> {
  const server = await connect(tool)
  try {
    return await server.call<T>(method, params)
  } finally {
    server.close()
  }
}

type Window = { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null }
type Limits = { limitName?: string | null; primary: Window | null; secondary: Window | null }
const span = (minutes: number | null): string =>
  minutes === null ? 'Limit' : minutes % 10_080 === 0 ? (minutes === 10_080 ? 'Week' : `${minutes / 10_080} weeks`) : minutes % 1440 === 0 ? `${minutes / 1440}d` : `${Math.round(minutes / 60)}h`

/** The main limit first, then those of single models under their own name. */
export function readLimits(answer: { rateLimits: Limits; rateLimitsByLimitId?: Record<string, Limits> | null }): UsageWindow[] {
  const buckets = Object.entries(answer.rateLimitsByLimitId ?? {})
  const all: [string, Limits][] = buckets.length ? buckets.sort(([a], [b]) => Number(b === 'codex') - Number(a === 'codex')) : [['codex', answer.rateLimits]]
  return all.flatMap(([id, limits]) =>
    [limits.primary, limits.secondary].flatMap((window) => {
      if (!window) return []
      const label = span(window.windowDurationMins)
      const main = id === 'codex'
      return [{
        id: main ? label.toLowerCase() : `${id}-${label.toLowerCase()}`,
        label: main ? label : `${label} (${limits.limitName ?? id})`,
        usedPercent: Math.min(100, Math.max(0, window.usedPercent)),
        resetsAt: window.resetsAt === null ? null : window.resetsAt * 1000
      }]
    })
  )
}

type CodexAccount = { type: string; email?: string | null; planType?: string }

export const codex: Driver = {
  folderVariable: 'CODEX_HOME',
  home: '.codex',
  prepare(folder, env) {
    const from = env['CODEX_HOME'] || join(env['HOME'] ?? homedir(), '.codex')
    // Conversations are shared, which is what lets one go on under another account.
    mkdirSync(join(from, 'sessions'), { recursive: true })
    share(from, folder, SHARED)
  },

  async identity(tool) {
    const { account } = await ask<{ account: CodexAccount | null }>(tool, 'account/read')
    return account && { email: account.email ?? null, plan: account.type === 'chatgpt' ? planName(account.planType) : 'API key' }
  },

  async usage(tool) {
    const windows = readLimits(await ask(tool, 'account/rateLimits/read'))
    return windows.length ? { status: 'ok', windows, message: null } : { status: 'unavailable', windows, message: 'This login has no plan limits.' }
  },

  signIn(tool, on, open) {
    let stop: (() => void) | null = null
    let cancelled = false
    const done = (async () => {
      const server = await connect(tool)
      stop = () => server.close()
      try {
        if (cancelled) throw new Error('Cancelled.')
        const finished = new Promise<void>((resolve, reject) =>
          server.on('account/login/completed', ({ success, error }) => (success ? resolve() : reject(new Error(typeof error === 'string' ? error : 'Codex could not sign in.'))))
        )
        finished.catch(() => {})
        const { authUrl } = await server.call<{ authUrl: string }>('account/login/start', { type: 'chatgpt' })
        on({ phase: 'waiting-browser', url: authUrl, code: null })
        open(authUrl)
        await Promise.race([finished, server.closed])
      } finally {
        server.close()
      }
    })()
    return { done, cancel: () => ((cancelled = true), stop?.()) }
  },

  signOut: async (tool) => void (await ask(tool, 'account/logout'))
}
