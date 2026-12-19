import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { HiveError, type Account, type AccountUsage, type AgentId, type HiveApi, type ProviderId, type Settings, type SignInState } from '@shared/contract'
import type { AgentAccount } from '../agents'
import type { Emit } from '../events'
import type { JsonFile } from '../json-file'
import type { Env } from '../shell-env'
import { claude } from './claude'
import { codex } from './codex'
import type { Driver, Identity, SignIn, Tool } from './driver'
import { mark, pointer, shellEnv } from './shell'

const SIGN_IN_TIMEOUT_MS = 10 * 60_000
const CHECK_EVERY_MS = 30_000

/** Antigravity documents no way to hold two logins, so it keeps its own. */
const DRIVERS = { claude, codex } satisfies Partial<Record<ProviderId, Driver>>
type Managed = keyof typeof DRIVERS
const PROVIDERS = Object.keys(DRIVERS) as Managed[]
const isManaged = (id: string): id is Managed => Object.hasOwn(DRIVERS, id)

const recordSchema = z.object({
  id: z.string().regex(/^[\w-]{1,80}$/), provider: z.enum(['claude', 'codex']),
  email: z.string().nullable().catch(null), plan: z.string().nullable().catch(null)
})
type Record_ = z.infer<typeof recordSchema>
const schema = z.object({
  managed: z.array(z.unknown()).catch([]).transform((items) => items.flatMap((item) => recordSchema.safeParse(item).data ?? [])),
  /** Managed ids only. A provider missing here uses the CLI's own login. */
  active: z.record(z.string(), z.string()).catch({}),
  labels: z.record(z.string(), z.string()).catch({})
})
export type AccountsState = z.infer<typeof schema>
export const parseAccounts = (raw: unknown): AccountsState => schema.parse(raw && typeof raw === 'object' ? raw : {})

const systemId = (provider: Managed) => `system-${provider}`
const text = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Deps = {
  store: JsonFile<AccountsState>
  /** Holds one login folder per managed account. */
  dir: string
  env: Promise<Env>
  settings: () => Settings
  emit: Emit
  /** Where the CLI is. Rejects when it is not installed. */
  locate: (id: AgentId) => Promise<{ file: string; env: Env }>
  open: (url: string) => void
  inUse: (accountId: string) => boolean
}

export class Accounts {
  private known: Account[] | null = null
  private reading: Promise<Account[]> | null = null
  private usages = new Map<string, AccountUsage>()
  private signIns = new Map<string, { provider: Managed; run: SignIn; cancelled: boolean }>()
  private timer: NodeJS.Timeout | null = null
  private refreshedAt = 0

  constructor(private readonly deps: Deps) {}

  start(): void {
    void this.connect()
    void this.point().catch((error: unknown) => console.error('[hive] could not tell shells which account to use', error))
    const tick = () => {
      if (Date.now() - this.refreshedAt < this.deps.settings().accounts.usageRefreshMinutes * 60_000) return
      void this.refreshUsage().catch((error: unknown) => console.error('[hive] could not read usage', error))
    }
    this.timer = setInterval(tick, CHECK_EVERY_MS)
    tick()
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    for (const signIn of this.signIns.values()) {
      signIn.cancelled = true
      signIn.run.cancel()
    }
  }

  private folder = (id: string) => join(this.deps.dir, id)
  private record = (id: string) => this.deps.store.value.managed.find((r) => r.id === id)
  private activeId = (provider: Managed): string => {
    const id = this.deps.store.value.active[provider]
    return id && this.record(id)?.provider === provider ? id : systemId(provider)
  }
  private envOf = (provider: Managed, id: string): Env =>
    id === systemId(provider) ? {} : { [DRIVERS[provider].folderVariable]: this.folder(id) }

  /** The login an agent starts with. A terminal keeps the one it had while it exists. */
  forAgent = (agentId: AgentId, accountId: string | null): AgentAccount | null => {
    if (!isManaged(agentId)) return null
    const kept = accountId && (accountId === systemId(agentId) || this.record(accountId)?.provider === agentId) ? accountId : null
    const id = kept ?? this.activeId(agentId)
    return { id, env: this.envOf(agentId, id) }
  }

  /** What a new shell gets, so an agent typed into it uses the login in use too. */
  forShell = (base: Env): Env =>
    shellEnv(this.deps.dir, PROVIDERS.map((provider) => ({ command: provider, variable: DRIVERS[provider].folderVariable, folder: this.inUse(provider, base) })))

  /** For `env`, in front of a command that has to run with the login in use whatever its shell has. */
  prefix = (agentId: AgentId, base: Env): string[] => {
    if (!isManaged(agentId)) return []
    const variable = DRIVERS[agentId].folderVariable
    const folder = this.inUse(agentId, base)
    return folder ? [`${variable}=${folder}`, `${mark(variable)}=${folder}`] : ['-u', variable, '-u', mark(variable)]
  }

  private inUse = (provider: Managed, base: Env): string | null => {
    const { folderVariable } = DRIVERS[provider]
    return this.envOf(provider, this.activeId(provider))[folderVariable] ?? base[folderVariable] ?? null
  }

  private async connect(): Promise<void> {
    const base = await this.deps.env
    for (const { id, provider } of this.deps.store.value.managed) if (existsSync(this.folder(id))) (DRIVERS[provider] as Driver).connect?.(this.folder(id), base)
  }

  /** Tells the shells that are already open. */
  private async point(): Promise<void> {
    const base = await this.deps.env
    mkdirSync(this.deps.dir, { recursive: true, mode: 0o700 })
    for (const provider of PROVIDERS) writeFileSync(join(this.deps.dir, pointer(provider)), this.inUse(provider, base) ?? '', { mode: 0o600 })
  }

  /** The login behind the folder a running agent was given. Null when it is one Hive does not know. */
  accountAt = (agentId: AgentId, given: Env, base: Env): string | null => {
    if (!isManaged(agentId)) return null
    const { folderVariable, home } = DRIVERS[agentId]
    const usual = (env: Env) => resolve(env[folderVariable] || join(base['HOME'] ?? homedir(), home))
    const folder = usual(given)
    if (folder === usual(base)) return systemId(agentId)
    return this.deps.store.value.managed.find((r) => r.provider === agentId && resolve(this.folder(r.id)) === folder)?.id ?? null
  }

  private async tool(provider: Managed, id: string): Promise<Tool> {
    const { file, env } = await this.deps.locate(provider)
    mkdirSync(this.deps.dir, { recursive: true, mode: 0o700 })
    return { file, env: { ...env, ...this.envOf(provider, id) }, cwd: this.deps.dir }
  }

  private async describe(provider: Managed, id: string): Promise<Account | null> {
    const system = id === systemId(provider)
    const record = this.record(id)
    let tool: Tool
    try {
      tool = await this.tool(provider, id)
    } catch {
      // Without the CLI there is no login of its own to show.
      if (system) return null
      tool = { file: '', env: {}, cwd: '' }
    }
    let email = record?.email ?? null
    let plan = record?.plan ?? null
    let status: Account['status'] = 'signed-in'
    try {
      const identity = tool.file ? await DRIVERS[provider].identity(tool) : null
      if (identity) ({ email, plan } = identity)
      else status = 'signed-out'
    } catch (error) {
      // Not knowing is not the same as being signed out. Usage will say what is wrong.
      console.warn(`[hive] could not read a ${provider} login:`, text(error))
      const before = this.known?.find((a) => a.id === id)
      if (before) ({ email, plan, status } = before)
    }
    const label = this.deps.store.value.labels[id] || email || 'Default login'
    return { id, provider, label, email, plan, kind: system ? 'system' : 'managed', active: this.activeId(provider) === id, status }
  }

  private read(): Promise<Account[]> {
    this.reading ??= (async () => {
      const { managed } = this.deps.store.value
      const ids = PROVIDERS.flatMap((p) => [[p, systemId(p)] as const, ...managed.filter((r) => r.provider === p).map((r) => [p, r.id] as const)])
      const found = (await Promise.all(ids.map(([provider, id]) => this.describe(provider, id)))).filter((a) => a !== null)
      // Something may have been renamed, chosen or removed meanwhile.
      this.known = found.filter((a) => a.kind === 'system' || this.record(a.id))
      this.publish()
      return this.known
    })().finally(() => (this.reading = null))
    return this.reading
  }

  /** Applies what is stored to what was read, and tells the window. */
  private publish(): void {
    const { labels } = this.deps.store.value
    this.known = (this.known ?? []).map((a) => ({
      ...a, active: this.activeId(a.provider as Managed) === a.id, label: labels[a.id] || a.email || 'Default login'
    }))
    this.deps.emit('accounts.changed', this.known)
  }

  private find(id: string): Account {
    const account = this.known?.find((a) => a.id === id)
    if (!account) throw new HiveError('not-found', 'That account is no longer here.')
    return account
  }

  private setUsage(usage: AccountUsage): void {
    if (this.known?.some((a) => a.id === usage.accountId)) this.usages.set(usage.accountId, usage)
  }
  private listUsage = (): AccountUsage[] => (this.known ?? []).flatMap((a) => this.usages.get(a.id) ?? [])
  private emitUsage = () => this.deps.emit('usage.changed', this.listUsage())

  private async refreshUsage(accountId?: string): Promise<void> {
    if (accountId === undefined) this.refreshedAt = Date.now()
    const accounts = (await this.read()).filter((a) => accountId === undefined || a.id === accountId)
    for (const { id, provider, status } of accounts) {
      const before = this.usages.get(id)
      if (status === 'signed-out') this.setUsage({ accountId: id, provider, status: 'unavailable', windows: [], updatedAt: null, message: 'Sign in to see usage.' })
      else this.setUsage({ accountId: id, provider, status: 'loading', windows: before?.windows ?? [], updatedAt: before?.updatedAt ?? null, message: null })
    }
    this.emitUsage()
    await Promise.all(
      accounts.filter((a) => a.status === 'signed-in').map(async ({ id, provider }) => {
        const before = this.usages.get(id)
        try {
          const reading = await DRIVERS[provider as Managed].usage(await this.tool(provider as Managed, id))
          const good = reading.status === 'ok'
          this.setUsage({
            accountId: id, provider, ...reading,
            windows: reading.status === 'error' ? (before?.windows ?? []) : reading.windows,
            updatedAt: good ? Date.now() : (before?.updatedAt ?? null)
          })
        } catch (error) {
          this.setUsage({ accountId: id, provider, status: 'error', windows: before?.windows ?? [], updatedAt: before?.updatedAt ?? null, message: text(error) })
        }
        this.emitUsage()
      })
    )
  }

  /** The browser signs in again with the account it has open, without asking which one. */
  private async refuseRepeated(provider: Managed, { email, plan, workspace }: Identity): Promise<void> {
    if (!email) return
    const ids = [systemId(provider), ...this.deps.store.value.managed.filter((r) => r.provider === provider).map((r) => r.id)]
    for (const id of ids) {
      const other: Identity | null = await this.tool(provider, id).then((tool) => DRIVERS[provider].identity(tool))
        // The CLI may not answer now. What it said last still counts.
        .catch(() => this.known?.find((a) => a.id === id && a.status === 'signed-in') ?? null)
      if (other?.email?.toLowerCase() !== email.toLowerCase()) continue
      if (workspace && other.workspace ? workspace !== other.workspace : plan !== other.plan) continue
      throw new Error(`Your browser signed in as ${email}, which is already here. Sign out there, or switch to the other account, and try again.`)
    }
  }

  private async signedIn(provider: Managed, id: string): Promise<void> {
    const identity = await DRIVERS[provider].identity(await this.tool(provider, id))
    if (!identity) throw new Error('The sign-in did not finish.')
    await this.refuseRepeated(provider, identity)
    const { store } = this.deps
    const record: Record_ = { id, provider, email: identity.email, plan: identity.plan }
    store.set({ ...store.value, managed: [...store.value.managed, record] })
    store.flush()
    // A read that began before this would not have the new account.
    await this.reading?.catch(() => {})
    await this.read()
  }

  readonly accounts: HiveApi['accounts'] = {
    list: async () => this.known ?? this.read(),
    setActive: async (id) => {
      const account = this.find(id)
      if (account.status === 'signed-out') throw new HiveError('signed-out', `${account.label} is signed out.`)
      const { store } = this.deps
      const active = { ...store.value.active }
      if (account.kind === 'system') delete active[account.provider]
      else active[account.provider] = id
      store.set({ ...store.value, active })
      await this.point()
      this.publish()
    },
    rename: async (id, label) => {
      this.find(id)
      const { store } = this.deps
      const labels = { ...store.value.labels }
      const name = label.trim().slice(0, 80)
      if (name) labels[id] = name
      else delete labels[id]
      store.set({ ...store.value, labels })
      this.publish()
    },
    remove: async (id) => {
      const account = this.find(id)
      if (account.kind === 'system') throw new HiveError('invalid', 'This login belongs to the CLI. Sign out from there.')
      if (this.deps.inUse(id)) throw new HiveError('conflict', `Close the terminals that use ${account.label} first.`)
      const provider = account.provider as Managed
      // Best effort: the folder goes away either way, and with it the login.
      await this.tool(provider, id).then((tool) => DRIVERS[provider].signOut(tool)).catch(() => {})
      const { store } = this.deps
      const { [id]: _label, ...labels } = store.value.labels
      const active = Object.fromEntries(Object.entries(store.value.active).filter(([, value]) => value !== id))
      store.set({ managed: store.value.managed.filter((r) => r.id !== id), active, labels })
      store.flush()
      await this.point()
      rmSync(this.folder(id), { recursive: true, force: true })
      this.usages.delete(id)
      this.known = this.known!.filter((a) => a.id !== id)
      this.publish()
      this.emitUsage()
    },
    startSignIn: async (provider) => {
      if (!isManaged(provider)) throw new HiveError('invalid', 'Antigravity keeps a single login. Sign in from its own CLI.')
      if ([...this.signIns.values()].some((s) => s.provider === provider)) throw new HiveError('conflict', 'A sign-in is already open.')
      const id = `${provider}-${randomUUID().slice(0, 8)}`
      const driver: Driver = DRIVERS[provider]
      const tool = await this.tool(provider, id)
      driver.prepare(this.folder(id), await this.deps.env)
      const tell = (state: SignInState) => this.deps.emit('accounts.signIn', { signInId: id, provider, state })
      const entry = { provider, run: driver.signIn(tool, tell, this.deps.open), cancelled: false }
      this.signIns.set(id, entry)
      let late = false
      const timer = setTimeout(() => ((late = true), entry.run.cancel()), SIGN_IN_TIMEOUT_MS)
      void entry.run.done
        .then(() => {
          if (entry.cancelled) throw new Error('Cancelled.')
          return this.signedIn(provider, id)
        })
        .then(
          () => {
            tell({ phase: 'done', accountId: id })
            void this.refreshUsage(id).catch(() => {})
          },
          (error: unknown) => {
            if (!this.record(id)) rmSync(this.folder(id), { recursive: true, force: true })
            tell(entry.cancelled ? { phase: 'cancelled' } : { phase: 'failed', message: late ? 'The sign-in took too long.' : text(error) })
          }
        )
        .finally(() => {
          clearTimeout(timer)
          this.signIns.delete(id)
        })
      return { signInId: id }
    },
    cancelSignIn: async (signInId) => {
      const entry = this.signIns.get(signInId)
      if (!entry) return
      entry.cancelled = true
      entry.run.cancel()
    }
  }

  readonly usage: HiveApi['usage'] = {
    list: async () => this.listUsage(),
    refresh: (accountId) => this.refreshUsage(accountId)
  }
}
