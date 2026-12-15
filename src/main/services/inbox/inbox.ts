import { z } from 'zod'
import { HiveError, INBOX_PROVIDERS, type HiveApi, type InboxConnection, type InboxItem, type InboxProvider, type InboxState } from '@shared/contract'
import type { Emit } from '../events'
import type { JsonFile } from '../json-file'
import type { Env } from '../shell-env'
import type { Fetch, Json } from './http'
import { PROVIDERS, type Secret } from './providers'

const REFRESH_MS = 3 * 60_000
const MAX_REMEMBERED = 3_000

const connection = z.object({ account: z.string(), site: z.string().nullable(), sealed: z.string() })
const schema = z.object({
  connections: z.partialRecord(z.enum(INBOX_PROVIDERS), connection).catch({}),
  /** When each item had last changed the last time the user opened it. */
  read: z.record(z.string(), z.number()).catch({}),
  /** Every item ever listed, per service. Missing until its first answer, which is not news. */
  known: z.partialRecord(z.enum(INBOX_PROVIDERS), z.array(z.string())).catch({})
})
export type InboxFile = z.infer<typeof schema>
export const parseInbox = (raw: unknown): InboxFile => schema.parse(raw && typeof raw === 'object' ? raw : {})

export type Vault = { seal(text: string): string; open(text: string): string }
type Live = { account: string; site: string | null; secret: Secret; remembered: boolean; error: string | null; items: Map<string, { item: InboxItem; ref: Json }> }
type Deps = { store: JsonFile<InboxFile>; env: Promise<Env>; emit: Emit; vault: Vault | null; fetch?: Fetch }

/** Work assigned to the user elsewhere. Tokens stay in this process and never reach the window. */
export class Inbox {
  private readonly live = new Map<InboxProvider, Live>()
  private readonly tools
  private timer: NodeJS.Timeout | null = null
  private refreshing: Promise<void> | null = null
  private refreshedAt: number | null = null
  /** Called with items seen for the first time, except those of a service's first answer. */
  onNew: (items: InboxItem[]) => void = () => {}

  constructor(private readonly deps: Deps) {
    this.tools = { env: deps.env, fetch: deps.fetch ?? ((url: string, init: RequestInit) => fetch(url, init)) }
    for (const provider of INBOX_PROVIDERS) {
      const saved = deps.store.value.connections[provider]
      if (!saved || !deps.vault) continue
      try {
        const secret = JSON.parse(deps.vault.open(saved.sealed)) as Secret
        this.live.set(provider, { account: saved.account, site: saved.site, secret, remembered: true, error: null, items: new Map() })
      } catch {
        // Another keyring, or a reinstalled system. The user connects again.
        console.error(`[hive] could not read the saved ${provider} connection`)
      }
    }
  }

  start(): void {
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS)
    void this.refresh()
  }
  dispose(): void {
    if (this.timer) clearInterval(this.timer)
  }

  private state(): InboxState {
    const connections = INBOX_PROVIDERS.map((provider): InboxConnection => {
      const live = this.live.get(provider)
      return { provider, connected: !!live, account: live?.account ?? null, site: live?.site ?? null, remembered: live?.remembered ?? true, error: live?.error ?? null }
    })
    const { read } = this.deps.store.value
    const items = [...this.live.values()]
      .flatMap((l) => [...l.items.values()].map(({ item }) => ({ ...item, unread: (read[item.id] ?? -1) < item.updatedAt })))
      .sort((a, b) => b.updatedAt - a.updatedAt)
    return { connections, items, refreshing: !!this.refreshing, refreshedAt: this.refreshedAt }
  }
  private changed(): void {
    this.deps.emit('inbox.changed', this.state())
  }

  private refresh(only?: InboxProvider): Promise<void> {
    if (this.refreshing) return only ? this.refreshing.then(() => this.refresh(only)) : this.refreshing
    if (!this.live.size) return Promise.resolve()
    this.refreshing = Promise.all([...this.live].filter(([p]) => !only || p === only).map(([p, live]) => this.fetchOne(p, live))).then((fresh) => {
      this.refreshing = null
      this.refreshedAt = Date.now()
      this.changed()
      const items = fresh.flat()
      if (items.length) this.onNew(items)
    })
    this.changed()
    return this.refreshing
  }

  private async fetchOne(provider: InboxProvider, live: Live): Promise<InboxItem[]> {
    try {
      const found = await PROVIDERS[provider].list(this.tools, live.secret)
      // Disconnected, or connected as someone else, while the answer was on its way.
      if (this.live.get(provider) !== live) return []
      const items: Live['items'] = new Map()
      for (const { item, ref } of found) {
        const id = [provider, item.kind, item.place, item.key].join(':').toLowerCase()
        // The same pull request can arrive as a review and as assigned. The first reason is the stronger one.
        if (!items.has(id)) items.set(id, { item: { ...item, id, provider, unread: true }, ref })
      }
      live.items = items
      live.error = null
      const { store } = this.deps
      const before = store.value.known[provider]
      const known = new Set(before)
      const fresh = before ? [...items.values()].map((e) => e.item).filter((item) => !known.has(item.id)) : []
      store.set({ ...store.value, known: { ...store.value.known, [provider]: [...new Set([...items.keys(), ...known])].slice(0, MAX_REMEMBERED) } })
      return fresh
    } catch (error) {
      if (!(error instanceof HiveError)) console.error(`[hive] could not read ${provider}`, error)
      live.error = error instanceof HiveError ? error.message : `${PROVIDERS[provider].name} sent something Hive did not expect.`
      return []
    }
  }

  private find(itemId: string) {
    const provider = INBOX_PROVIDERS.find((p) => itemId.startsWith(`${p}:`))
    const live = provider && this.live.get(provider)
    const entry = live?.items.get(itemId)
    if (!provider || !live || !entry) throw new HiveError('not-found', 'That item is no longer in the inbox.')
    return { provider: PROVIDERS[provider], secret: live.secret, ...entry }
  }
  private check(provider: InboxProvider): void {
    if (!INBOX_PROVIDERS.includes(provider)) throw new HiveError('invalid', 'Unknown service.')
  }

  readonly api: HiveApi['inbox'] = {
    get: async () => this.state(),
    refresh: () => this.refresh(),
    connect: async (provider, credentials) => {
      this.check(provider)
      const { secret, account, site } = await PROVIDERS[provider].connect(this.tools, credentials ?? {})
      const { store, vault } = this.deps
      this.live.set(provider, { account, site, secret, remembered: !!vault, error: null, items: new Map() })
      const { [provider]: _old, ...known } = store.value.known
      const { [provider]: _saved, ...connections } = store.value.connections
      store.set({
        ...store.value, known,
        connections: vault ? { ...connections, [provider]: { account, site, sealed: vault.seal(JSON.stringify(secret)) } } : connections
      })
      await this.refresh(provider)
    },
    disconnect: async (provider) => {
      this.check(provider)
      this.live.delete(provider)
      const { store } = this.deps
      const { [provider]: _known, ...known } = store.value.known
      const { [provider]: _saved, ...connections } = store.value.connections
      const read = Object.fromEntries(Object.entries(store.value.read).filter(([id]) => !id.startsWith(`${provider}:`)))
      store.set({ connections, known, read })
      // A removed token should not wait for the next save.
      store.flush()
      this.changed()
    },
    detail: async (itemId) => {
      const { provider, secret, ref } = this.find(itemId)
      return provider.detail(this.tools, secret, ref)
    },
    comment: async (itemId, text) => {
      const body = typeof text === 'string' ? text.trim() : ''
      if (!body) throw new HiveError('invalid', 'Write a comment first.')
      const { provider, secret, ref } = this.find(itemId)
      await provider.comment(this.tools, secret, ref, body.slice(0, 30_000))
    },
    markRead: async (itemIds) => {
      const { store } = this.deps
      const at = new Map([...this.live.values()].flatMap((l) => [...l.items.values()].map(({ item }) => [item.id, item.updatedAt] as const)))
      const opened = itemIds.filter((id) => at.has(id)).map((id) => [id, at.get(id)!] as const)
      if (!opened.length) return
      const read = Object.entries({ ...store.value.read, ...Object.fromEntries(opened) })
      store.set({ ...store.value, read: Object.fromEntries(read.sort((a, b) => b[1] - a[1]).slice(0, MAX_REMEMBERED)) })
      this.changed()
    }
  }
}
