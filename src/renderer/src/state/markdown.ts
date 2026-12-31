import { marked, type Token, type Tokens } from 'marked'

/** A heading, a paragraph, a list. `key` stays the same while its text does, wherever it moves. */
export type Block = { key: string; token: Token; fresh: boolean }
export type Page = { text: string; matter: string; blocks: Block[] }

const MATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/** `before` is the page this one replaces. What it did not have is fresh, unless nothing was kept. */
export function readPage(text: string, before?: Page): Page {
  const matter = MATTER.exec(text)
  const tokens = marked.lexer(matter ? text.slice(matter[0].length) : text, { gfm: true })
  const seen = new Map<string, number>()
  const old = new Set(before?.blocks.map((b) => b.key))
  const blocks = tokens
    .filter((t) => t.type !== 'space' && t.type !== 'def')
    .map((token): Block => {
      const raw = token.raw.trim()
      const nth = seen.get(raw) ?? 0
      seen.set(raw, nth + 1)
      const key = nth + ' ' + raw
      return { key, token, fresh: !!before && !old.has(key) }
    })
  if (!blocks.some((b) => !b.fresh)) for (const block of blocks) block.fresh = false
  return { text, matter: matter?.[1]?.trim() ?? '', blocks }
}

const plain = (tokens: Token[]): string =>
  tokens.map((t) => ('tokens' in t && t.tokens ? plain(t.tokens) : t.type === 'html' ? '' : ((t as Tokens.Text).text ?? ''))).join('')

/** The name GitHub gives a heading, for links such as `#getting-started`. */
export const slug = (tokens: Token[]): string =>
  plain(tokens).trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-')

export type Target = { kind: 'web'; url: string } | { kind: 'heading'; id: string } | { kind: 'file'; path: string }

/** Where a link of a file goes. Null for what Hive does not open, such as a path outside of the worktree. */
export function targetOf(from: string, href: string): Target | null {
  if (/^https?:\/\//i.test(href)) return { kind: 'web', url: href }
  let path: string
  try {
    if (href.startsWith('#')) return { kind: 'heading', id: decodeURIComponent(href.slice(1)).toLowerCase() }
    path = decodeURIComponent(href.replace(/[?#].*$/, ''))
  } catch {
    return null
  }
  if (!path || path.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(path)) return null
  const parts = path.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.length) return null
      parts.pop()
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.length ? { kind: 'file', path: parts.join('/') } : null
}
