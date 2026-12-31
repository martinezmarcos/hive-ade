import { createContext, createElement, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Token, Tokens } from 'marked'
import { hive } from '../api'
import { run } from '../state/data'
import { docAt, textOf } from '../state/docs'
import { openContent } from '../state/layout'
import { readPage, slug, targetOf } from '../state/markdown'
import { Icon } from './Icons'
import { useBlobUrl } from './Image'
import { ScrollArea } from './ScrollArea'

/** The file that is shown, which its links and images are relative to. */
const Place = createContext({ worktree: '', path: '' })

function Link({ href, title, children }: { href: string; title?: string | null | undefined; children: ReactNode }) {
  const { worktree, path } = useContext(Place)
  const target = targetOf(path, href)
  if (!target) return <>{children}</>
  return (
    <a
      href={href}
      title={title || (target.kind === 'web' ? target.url : target.kind === 'file' ? target.path : undefined)}
      // The page is the app, so nothing may navigate it. Not a middle click either.
      onAuxClick={(e) => e.preventDefault()}
      onClick={(e) => {
        e.preventDefault()
        if (target.kind === 'web') run(hive.system.openExternal(target.url))
        else if (target.kind === 'file') run(openContent(worktree, { kind: 'file', path: target.path }))
        else {
          const page = e.currentTarget.closest('.markdown')
          const heading = [...(page?.querySelectorAll<HTMLElement>('[data-heading]') ?? [])].find((h) => h.dataset['heading'] === target.id)
          heading?.scrollIntoView({ block: 'start', behavior: e.currentTarget.closest('[data-reduced=true]') ? 'auto' : 'smooth' })
        }
      }}
    >
      {children}
    </a>
  )
}

/** One of the worktree. Those of the web stay a link: loading one tells its server who reads this, and when. */
function Picture({ src, alt, width }: { src: string; alt: string; width?: number | undefined }) {
  const { worktree, path } = useContext(Place)
  const target = targetOf(path, src)
  const file = target?.kind === 'file' ? target.path : null
  const [blob, setBlob] = useState<Blob | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!file) return
    let live = true
    let version = ''
    const load = () =>
      hive.files.read(worktree, file).then(
        (content) => {
          if (!live) return
          const image = content.kind === 'image' ? new Blob([content.data], { type: content.type })
            : content.kind === 'text' && /\.svg$/i.test(file) ? new Blob([content.text], { type: 'image/svg+xml' }) : null
          setFailed(!image)
          if (!image || !('version' in content) || content.version === version) return
          version = content.version
          setBlob(image)
        },
        () => live && setFailed(true)
      )
    void load()
    const off = hive.on('files.changed', (e) => void (e.worktreeId === worktree && (!e.paths.length || e.paths.includes(file)) && load()))
    return () => {
      live = false
      off()
    }
  }, [worktree, file])
  const url = useBlobUrl(blob)
  const label = alt || src.split('/').at(-1)!
  if (target?.kind === 'web') return <Link href={src}>{label}</Link>
  if (!file || failed) return <span className="picture-missing" title={src}><Icon name="file" size={13} />{label}</span>
  return url ? <img src={url} alt={alt} width={width} draggable={false} /> : null
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [parts, setParts] = useState<{ code: string; parts: { text: string; look: string }[] } | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!language) return
    let live = true
    import('../editor/highlight').then(({ highlight }) => highlight(code, language)).then(
      (found) => live && found && setParts({ code, parts: found }),
      () => {}
    )
    return () => void (live = false)
  }, [code, language])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <div className="code-block">
      <pre tabIndex={0}><code>{parts?.code === code ? parts.parts.map((p, i) => p.look ? <span key={i} className={p.look}>{p.text}</span> : p.text) : code}</code></pre>
      <button type="button" data-copied={copied || undefined} onClick={() => run(hive.system.writeClipboard(code).then(() => setCopied(true)))}>
        {copied ? <><Icon name="check" size={12} />Copied</> : 'Copy'}
      </button>
    </div>
  )
}

/** What people write as HTML in a README. The rest gives only its text, and nothing gets an attribute that does something. */
const TAGS = new Set(['p', 'div', 'span', 'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 's', 'del', 'code', 'pre', 'kbd', 'sub', 'sup', 'mark', 'small', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'details', 'summary', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'dl', 'dt', 'dd'])
const EMPTY = new Set(['br', 'hr'])
const DROPPED = new Set(['script', 'style', 'template', 'iframe', 'object', 'noscript', 'title'])
function fromHtml(html: string): ReactNode {
  // A document of the parser runs nothing and loads nothing.
  const walk = (node: Node, key: number): ReactNode => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent
    if (!(node instanceof Element)) return null
    const tag = node.localName
    if (DROPPED.has(tag)) return null
    if (tag === 'img') return <Picture key={key} src={node.getAttribute('src') ?? ''} alt={node.getAttribute('alt') ?? ''} width={parseInt(node.getAttribute('width') ?? '') || undefined} />
    if (EMPTY.has(tag)) return createElement(tag, { key })
    const children = [...node.childNodes].map(walk)
    if (tag === 'a') return <Link key={key} href={node.getAttribute('href') ?? ''}>{children}</Link>
    if (!TAGS.has(tag)) return <span key={key}>{children}</span>
    return createElement(tag, { key, ...(node.getAttribute('align') === 'center' ? { className: 'centered' } : {}) }, ...children)
  }
  return [...new DOMParser().parseFromString(html, 'text/html').body.childNodes].map(walk)
}
/** `&amp;` and the like, which are not markup. */
const decoded = (text: string) =>
  /&[#\w]+;/.test(text) ? new DOMParser().parseFromString(text.replace(/</g, '&lt;'), 'text/html').body.textContent : text

/** Pairs that come as an opening token, what is inside, and a closing one. */
const PAIR = /^<(kbd|sub|sup|b|strong|i|em|u|s|del|mark|small|code)\s*>$/i
function paired(tokens: Token[]): (Token | { tag: string; inside: Token[] })[] {
  const out: (Token | { tag: string; inside: Token[] })[] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    const tag = token.type === 'html' ? PAIR.exec(token.raw.trim())?.[1]?.toLowerCase() : undefined
    const end = tag ? tokens.findIndex((t, j) => j > i && t.type === 'html' && t.raw.trim().toLowerCase() === `</${tag}>`) : -1
    out.push(end < 0 ? token : { tag: tag!, inside: tokens.slice(i + 1, end) })
    if (end > 0) i = end
  }
  return out
}

function inline(tokens: Token[]): ReactNode[] {
  return paired(tokens).map((token, i) => {
    if ('inside' in token) return createElement(token.tag, { key: i }, ...inline(token.inside))
    const t = token as Tokens.Generic
    const inside = () => inline(t.tokens ?? [])
    switch (t.type) {
      case 'strong': return <strong key={i}>{inside()}</strong>
      case 'em': return <em key={i}>{inside()}</em>
      case 'del': return <del key={i}>{inside()}</del>
      case 'codespan': return <code key={i}>{t['text']}</code>
      case 'br': return <br key={i} />
      case 'link': return <Link key={i} href={t['href']} title={t['title']}>{inside()}</Link>
      case 'image': return <Picture key={i} src={t['href']} alt={t['text']} />
      // Half of a pair comes alone here, so only what is whole by itself is drawn.
      case 'html': return /^<(img|br)\b/i.test(t.raw) ? <span key={i}>{fromHtml(t.raw)}</span> : null
      case 'checkbox': return null
      case 'escape': return t['text']
      default: return t.tokens ? <span key={i}>{inside()}</span> : decoded(t['text'] ?? t.raw)
    }
  })
}

function Item({ item }: { item: Tokens.ListItem }) {
  return (
    <li className={item.task ? 'task' : undefined}>
      {item.task && <span className="task-box" role="img" aria-label={item.checked ? 'Done' : 'To do'} data-done={item.checked || undefined}>{item.checked && <Icon name="check" size={11} />}</span>}
      {item.tokens.map((t, i) => t.type === 'text' ? <span key={i}>{inline((t as Tokens.Text).tokens ?? [t])}</span> : <Part key={i} token={t} />)}
    </li>
  )
}

function Part({ token }: { token: Token }): ReactNode {
  const t = token as Tokens.Generic
  switch (t.type) {
    case 'heading': return createElement('h' + (t as Tokens.Heading).depth, { 'data-heading': slug(t.tokens!) }, ...inline(t.tokens!))
    case 'paragraph': return <p>{inline(t.tokens!)}</p>
    case 'code': return <CodeBlock code={t['text']} language={(t['lang'] ?? '').split(/[\s{,:]/)[0]} />
    case 'blockquote': {
      const note = /^\[!(note|tip|important|warning|caution)\]/i.exec(t['text'])?.[1]?.toLowerCase()
      return <blockquote data-note={note}>{t.tokens!.map((inner, i) => <Part key={i} token={note && !i ? withoutNote(inner) : inner} />)}</blockquote>
    }
    case 'list': {
      const list = t as Tokens.List
      const items = list.items.map((item, i) => <Item key={i} item={item} />)
      return list.ordered ? <ol start={list.start || 1}>{items}</ol> : <ul>{items}</ul>
    }
    case 'table': {
      const table = t as Tokens.Table
      const cell = (c: Tokens.TableCell, i: number, Tag: 'th' | 'td') => <Tag key={i} style={c.align ? { textAlign: c.align } : undefined}>{inline(c.tokens)}</Tag>
      return <div className="prose-table" tabIndex={0} role="group" aria-label="Table"><table>
        <thead><tr>{table.header.map((c, i) => cell(c, i, 'th'))}</tr></thead>
        <tbody>{table.rows.map((row, r) => <tr key={r}>{row.map((c, i) => cell(c, i, 'td'))}</tr>)}</tbody>
      </table></div>
    }
    case 'hr': return <hr />
    case 'html': return fromHtml(t.raw)
    case 'space': case 'def': case 'checkbox': return null
    default: return <p>{inline([t])}</p>
  }
}
/** GitHub writes the kind of a note in its first line. The border of the note says it here. */
function withoutNote(token: Token): Token {
  const t = token as Tokens.Generic
  const [first, ...rest] = t.tokens ?? []
  if (!first) return token
  const text = ((first as Tokens.Text).text ?? '').replace(/^\[![a-z]+\]\s*/i, '')
  return { ...t, tokens: [{ ...first, text, raw: text } as Token, ...rest] } as Token
}

/** A Markdown file as it reads. It follows the disk, and what an agent just wrote lights up. */
export function Markdown({ id, worktree, path, version, focused }: { id: string; worktree: string; path: string; version: string | null; focused: boolean }) {
  const text = useMemo(() => (void version, textOf(id)), [id, version])
  const [page, setPage] = useState(() => readPage(text))
  if (page.text !== text) setPage(readPage(text, page))
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = host.current!.querySelector<HTMLElement>('.scroll-viewport')!
    const doc = docAt(id)
    view.scrollTop = doc?.previewScroll ?? 0
    const keep = () => {
      if (doc) doc.previewScroll = view.scrollTop
    }
    view.addEventListener('scroll', keep, { passive: true })
    return () => view.removeEventListener('scroll', keep)
  }, [id])
  useEffect(() => {
    if (focused && !document.querySelector('dialog[open]')) host.current?.querySelector<HTMLElement>('.markdown')?.focus({ preventScroll: true })
  }, [focused, id])
  const place = useMemo(() => ({ worktree, path }), [worktree, path])
  return (
    <Place value={place}>
      <ScrollArea containerRef={host} className="markdown-scroll">
        <article className="markdown" tabIndex={-1}>
          {page.matter && <pre className="matter">{page.matter}</pre>}
          {page.blocks.map((block) => <div key={block.key} className={block.fresh ? 'block fresh' : 'block'}><Part token={block.token} /></div>)}
          {!page.matter && !page.blocks.length && <p className="markdown-empty">Nothing written yet.</p>}
        </article>
      </ScrollArea>
    </Place>
  )
}
