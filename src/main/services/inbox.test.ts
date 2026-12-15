import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { InboxItem } from '@shared/contract'
import { JsonFile } from './json-file'
import { adfToText, htmlToText, siteOf, textToAdf, type Json } from './inbox/http'
import { Inbox, parseInbox, type Vault } from './inbox/inbox'

const TOKEN = 'very-secret-token'
const vault: Vault = { seal: (t) => Buffer.from(t).toString('base64'), open: (t) => Buffer.from(t, 'base64').toString() }
const issue = (key: string, updated = '2026-01-02T00:00:00Z'): Json => ({ key, fields: { summary: key, status: { name: 'To Do' }, project: { name: 'Shop' }, labels: [], updated } })

function setup(withVault: Vault | null = vault) {
  const path = join(mkdtempSync(join(tmpdir(), 'hive-inbox-')), 'inbox.json')
  const server = { issues: [issue('ENG-1')], status: 200, calls: [] as { url: string; init: RequestInit }[] }
  const fetch = async (url: string, init: RequestInit) => {
    server.calls.push({ url, init })
    const body = url.endsWith('/myself') ? { displayName: 'Ada' } : url.includes('/search/jql') ? { issues: server.issues } : {}
    return new Response(JSON.stringify(body), { status: server.status })
  }
  const open = () => {
    const store = new JsonFile(path, parseInbox)
    const inbox = new Inbox({ store, env: Promise.resolve({}), emit: () => {}, vault: withVault, fetch })
    const fresh: InboxItem[] = []
    inbox.onNew = (items) => fresh.push(...items)
    return { inbox, store, fresh }
  }
  return { path, server, open }
}
const credentials = { site: 'acme', email: 'ada@acme.com', token: TOKEN }

describe('inbox', () => {
  it('keeps the token out of the window and out of the file in plain text', async () => {
    const { open, path } = setup()
    const { inbox, store } = open()
    await inbox.api.connect('jira', credentials)
    store.flush()
    const state = await inbox.api.get()
    expect(state.connections.find((c) => c.provider === 'jira')).toMatchObject({ connected: true, account: 'Ada', site: 'acme.atlassian.net', remembered: true })
    expect(JSON.stringify(state)).not.toContain(TOKEN)
    expect(readFileSync(path, 'utf8')).not.toContain(TOKEN)
    // And it is still connected after a restart.
    const again = open().inbox
    await again.api.refresh()
    expect((await again.api.get()).items.map((i) => i.key)).toEqual(['ENG-1'])
  })

  it('saves nothing without a keyring, and says so', async () => {
    const { open, path } = setup(null)
    const { inbox, store } = open()
    await inbox.api.connect('jira', credentials)
    store.flush()
    expect(readFileSync(path, 'utf8')).not.toMatch(/sealed|very-secret/)
    expect((await inbox.api.get()).connections.find((c) => c.provider === 'jira')!.remembered).toBe(false)
  })

  it('does not call the first answer news, and reports later items once', async () => {
    const { open, server } = setup()
    const { inbox, fresh, store } = open()
    await inbox.api.connect('jira', credentials)
    expect(fresh).toEqual([])
    server.issues = [issue('ENG-2'), issue('ENG-1')]
    await inbox.api.refresh()
    await inbox.api.refresh()
    expect(fresh.map((i) => i.key)).toEqual(['ENG-2'])
    // Assigned while Hive was closed: still news on the next start, and only then.
    store.flush()
    server.issues = [issue('ENG-3'), issue('ENG-2')]
    const next = open()
    await next.inbox.api.refresh()
    expect(next.fresh.map((i) => i.key)).toEqual(['ENG-3'])
  })

  it('keeps the items and shows why when a refresh fails', async () => {
    const { open, server } = setup()
    const { inbox } = open()
    await inbox.api.connect('jira', credentials)
    server.status = 401
    await inbox.api.refresh()
    const state = await inbox.api.get()
    expect(state.items).toHaveLength(1)
    expect(state.connections.find((c) => c.provider === 'jira')!.error).toMatch(/token/)
  })

  it('marks an item unread again when it changes', async () => {
    const { open, server } = setup()
    const { inbox } = open()
    await inbox.api.connect('jira', credentials)
    const [item] = (await inbox.api.get()).items
    await inbox.api.markRead([item!.id])
    expect((await inbox.api.get()).items[0]!.unread).toBe(false)
    server.issues = [issue('ENG-1', '2026-01-03T00:00:00Z')]
    await inbox.api.refresh()
    expect((await inbox.api.get()).items[0]!.unread).toBe(true)
  })

  it('forgets everything about a service when it is disconnected', async () => {
    const { open, path } = setup()
    const { inbox } = open()
    await inbox.api.connect('jira', credentials)
    await inbox.api.disconnect('jira')
    expect((await inbox.api.get()).items).toEqual([])
    expect(readFileSync(path, 'utf8')).not.toMatch(/jira|sealed/)
  })

  it('never sends a token over http or through a redirect', async () => {
    const { open, server } = setup()
    const { inbox } = open()
    await expect(inbox.api.connect('gitlab', { site: 'http://git.acme.com', token: TOKEN })).rejects.toMatchObject({ code: 'invalid' })
    expect(server.calls).toHaveLength(0)
    await inbox.api.connect('jira', credentials)
    expect(server.calls.every((c) => c.init.redirect === 'error' && c.url.startsWith('https://acme.atlassian.net/'))).toBe(true)
  })

  it('keeps a comment that a refused token stopped from looking sent', async () => {
    const { open, server } = setup()
    const { inbox } = open()
    await inbox.api.connect('jira', credentials)
    server.status = 403
    await expect(inbox.api.comment('jira:issue:shop:eng-1', 'Hi')).rejects.toMatchObject({ code: 'signed-out' })
    await vi.waitFor(() => expect(server.calls.at(-1)!.init.method).toBe('POST'))
  })
})

describe('text from other services', () => {
  it('reads Azure HTML as text', () => {
    expect(htmlToText('<style>p{}</style><div>One &amp; <b>two</b></div><ul><li>a</li><li>&#8364;</li></ul>')).toBe('One & two\n\n- a\n- €')
    // Escaped markup is text too, and stays that way.
    expect(htmlToText('&lt;script&gt;')).toBe('<script>')
  })
  it('keeps the lines of a comment through the Jira format', () => {
    expect(adfToText(textToAdf('One\ntwo\n\nThree'))).toBe('One\ntwo\nThree')
  })
  it('accepts the addresses people paste', () => {
    expect(siteOf('gitlab.acme.com/', 'GitLab', true)).toBe('https://gitlab.acme.com')
    expect(siteOf('https://host.com/gitlab/', 'GitLab', true)).toBe('https://host.com/gitlab')
    expect(() => siteOf('https://ada@acme.com', 'site')).toThrow()
  })
})
