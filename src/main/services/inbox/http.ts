import { HiveError } from '@shared/contract'

export type Json = Record<string, any>
export type Request = { method?: 'GET' | 'POST'; headers: Record<string, string>; body?: unknown }
/** Replaced in tests. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>

/** One JSON request. Redirects are refused, because they would carry the token to another place. */
export async function json(fetch: Fetch, name: string, url: string, { method = 'GET', headers, body }: Request): Promise<any> {
  let response: Response
  try {
    response = await fetch(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
  } catch {
    throw new HiveError('network', `${name} did not answer. Check the address and your connection.`)
  }
  // Azure DevOps answers a bad token with 203 and a sign-in page.
  if (response.status === 401 || response.status === 203) throw new HiveError('signed-out', `${name} did not accept the token.`)
  if (response.status === 403) throw new HiveError('signed-out', `The ${name} token is missing a permission.`)
  if (response.status === 404) throw new HiveError('not-found', `${name} could not find that.`)
  if (response.status === 429) throw new HiveError('network', `${name} asks to slow down. Hive will try again later.`)
  if (!response.ok) throw new HiveError('network', `${name} answered with an error (${response.status}).`)
  return response.json().catch(() => {
    throw new HiveError('network', `${name} sent an answer Hive could not read. Check the address.`)
  })
}

/** The origin of a site typed by hand, always https: the token travels on every request. */
export function siteOf(text: string, what: string, path = false): string {
  const raw = text.trim()
  const url = URL.canParse(raw.includes('://') ? raw : `https://${raw}`) ? new URL(raw.includes('://') ? raw : `https://${raw}`) : null
  if (!raw || !url || !url.hostname.includes('.')) throw new HiveError('invalid', `Enter the address of your ${what}.`)
  if (url.protocol !== 'https:') throw new HiveError('invalid', `The ${what} address has to use https.`)
  if (url.username || url.password) throw new HiveError('invalid', `Leave the user name out of the ${what} address.`)
  return url.origin + (path ? url.pathname.replace(/\/+$/, '') : '')
}

export const time = (value: unknown): number => {
  const at = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(at) ? at : 0
}

export const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
/** Readable text out of the HTML that Azure DevOps stores. The result is shown as text, never as markup. */
export const htmlToText = (html: string): string =>
  html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>|<\/(p|div|h\d|tr|ul|ol|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole
      const code = name[1]!.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** Jira keeps text as a tree of nodes. */
export function adfToText(node: Json | null | undefined): string {
  if (!node) return ''
  const inner = (): string => (node['content'] ?? []).map(adfToText).join('')
  switch (node['type']) {
    case 'text': return node['text'] ?? ''
    case 'hardBreak': return '\n'
    case 'mention': case 'emoji': return node['attrs']?.text ?? node['attrs']?.shortName ?? ''
    case 'inlineCard': case 'blockCard': return node['attrs']?.url ?? ''
    case 'listItem': return `- ${inner().trim()}\n`
    case 'paragraph': case 'codeBlock': case 'tableRow': return `${inner()}\n`
    case 'heading': return `\n${inner()}\n`
    case 'doc': return inner().replace(/\n{3,}/g, '\n\n').trim()
    default: return inner()
  }
}
export const textToAdf = (text: string): Json => ({
  type: 'doc', version: 1,
  content: text.split(/\n{2,}/).map((block) => ({
    type: 'paragraph',
    content: block.split('\n').flatMap((line, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line }] : [])])
  }))
})
