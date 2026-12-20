import { useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { EditorState, Text, type Range } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, gutter, keymap, WidgetType } from '@codemirror/view'
import type { FileDiff, ReviewComment } from '@shared/contract'
import { viewerExtensions } from '../editor/setup'
import { commentRow, rowsFor, type Row } from '../editor/reviewRows'

type Block = { row: number; host: HTMLElement }
type Anchor = Omit<ReviewComment, 'id' | 'text'>

class LineMark extends GutterMarker {
  constructor(readonly row: Row) { super() }
  toDOM() {
    const span = document.createElement('span')
    span.className = 'review-line-number'
    span.textContent = this.row.line === undefined ? '' : (this.row.change === 'before' ? '−' : this.row.change === 'after' ? '+' : ' ') + this.row.line
    if (this.row.side) {
      const plus = document.createElement('span')
      plus.className = 'review-line-plus'
      plus.textContent = '+'
      span.append(plus)
    }
    return span
  }
}
class CommentWidget extends WidgetType {
  constructor(readonly host: HTMLElement) { super() }
  eq(other: CommentWidget) { return this.host === other.host }
  toDOM() { return this.host }
  ignoreEvent() { return true }
}

function CodeSide({ rows, diff, whitespace, blocks, open }: {
  rows: Row[]; diff: FileDiff; whitespace: boolean
  blocks: Block[]
  open: (anchor: Anchor) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef<{ element: HTMLElement; start?: number; end?: number } | null>(null)
  const callback = useRef(open)
  callback.current = open
  useEffect(() => {
    let start: number | null = null
    function select(first: number, last: number) {
      const row = rows[first - 1], end = rows[last - 1]
      if (!row?.side || !end?.side || row.side !== end.side || row.line === undefined || end.line === undefined) return
      const startLine = Math.min(row.line, end.line), endLine = Math.max(row.line, end.line)
      callback.current({ path: diff.path, side: row.side, startLine, endLine, quote: diff[row.side].split(/\r?\n/).slice(startLine - 1, endLine).join('\n') })
    }
    const doc = Text.of(rows.length ? rows.map(r => r.text) : [''])
    const marks: Range<Decoration>[] = []
    rows.forEach((row, i) => {
      if (row.change) marks.push(Decoration.line({ class: 'review-line-' + row.change }).range(doc.line(i + 1).from))
    })
    for (const { row, host } of blocks) {
      marks.push(Decoration.widget({ widget: new CommentWidget(host), block: true, side: 1 }).range(doc.line(row + 1).to))
    }
    const view = new EditorView({
      doc, parent: host.current!,
      extensions: [
        viewerExtensions(diff.path, whitespace, true), EditorState.readOnly.of(true),
        EditorView.decorations.of(Decoration.set(marks, true)),
        gutter({
          class: 'review-gutter',
          lineMarker: (view, block) => new LineMark(rows[view.state.doc.lineAt(block.from).number - 1] ?? { text: '' }),
          domEventHandlers: {
            mousedown: (view, block, event) => {
              if ((event as MouseEvent).button !== 0) return false
              start = view.state.doc.lineAt(block.from).number
              return true
            }
          }
        }),
        keymap.of([{ key: 'Mod-Alt-m', run: view => {
          const range = view.state.selection.main
          select(view.state.doc.lineAt(range.from).number, view.state.doc.lineAt(Math.max(range.from, range.to - 1)).number)
          return true
        }}]),
        EditorView.domEventHandlers({
          mouseup: (_event, view) => {
            if (start !== null) return false
            const selection = view.state.selection.main
            if (!selection.empty) select(view.state.doc.lineAt(selection.from).number, view.state.doc.lineAt(Math.max(selection.from, selection.to - 1)).number)
            return false
          }
        })
      ]
    })
    const measure = new ResizeObserver(() => view.requestMeasure())
    blocks.forEach(block => measure.observe(block.host))
    function finish(event: MouseEvent) {
      if (start === null) return
      const first = start
      start = null
      const block = view.lineBlockAtHeight(event.clientY - view.documentTop)
      select(first, view.state.doc.lineAt(block.from).number)
    }
    window.addEventListener('mouseup', finish)
    const focus = restoreFocus.current
    if (focus) requestAnimationFrame(() => {
      if (!focus.element.isConnected) return
      focus.element.focus()
      if (focus.element instanceof HTMLTextAreaElement && focus.start !== undefined) focus.element.setSelectionRange(focus.start, focus.end ?? focus.start)
    })
    return () => {
      const current = document.activeElement
      restoreFocus.current = current instanceof HTMLElement && view.dom.contains(current)
        ? { element: current, ...(current instanceof HTMLTextAreaElement ? { start: current.selectionStart, end: current.selectionEnd } : {}) }
        : null
      window.removeEventListener('mouseup', finish)
      measure.disconnect()
      view.destroy()
    }
  }, [rows, diff, whitespace, blocks])
  return <div className="review-code code diff" ref={host} />
}

export function ReviewEditor({ diff, split, collapse, whitespace, items, open }: {
  diff: FileDiff; split: boolean; collapse: boolean; whitespace: boolean
  items: { comment: ReviewComment; content: React.ReactNode }[]
  open: (anchor: Anchor) => void
}) {
  const signature = JSON.stringify(items.map(i => ({ ...i.comment, text: '' })))
  const hosts = useRef(new Map<string, HTMLElement>())
  const anchors = useMemo(() => {
    const comments = JSON.parse(signature) as ReviewComment[]
    const next = new Map<string, HTMLElement>()
    const entries = comments.map(comment => {
      const host = hosts.current.get(comment.id) ?? document.createElement('div')
      host.className = 'review-comment-host'
      next.set(comment.id, host)
      return { comment, host }
    })
    hosts.current = next
    return entries
  }, [signature])
  const rows = useMemo(() => rowsFor(diff, split, collapse, anchors.map(a => a.comment)), [diff, split, collapse, anchors])
  const container = useRef<HTMLDivElement>(null)
  const horizontalOffset = useRef(0)
  const { blocks, pairs } = useMemo(() => {
    const blocks: Block[][] = rows.map(() => [])
    const pairs: { host: HTMLElement; spacer: HTMLElement }[] = []
    for (const anchor of anchors) {
      const placement = commentRow(rows, diff, anchor.comment)
      if (!placement) continue
      const { side, row } = placement
      blocks[side]!.push({ row, host: anchor.host })
      if (split) {
        const spacer = document.createElement('div')
        spacer.setAttribute('aria-hidden', 'true')
        blocks[1 - side]!.push({ row, host: spacer })
        pairs.push({ host: anchor.host, spacer })
      }
    }
    return { blocks, pairs }
  }, [rows, diff, anchors, split])
  useEffect(() => {
    const scrollers = Array.from(container.current!.querySelectorAll<HTMLElement>('.cm-scroller'))
    const contents = scrollers.map(el => el.querySelector<HTMLElement>('.cm-content')!)
    let viewportWidths: number[] = []
    const update = () => {
      const widths = scrollers.map(el => el.clientWidth)
      const resized = widths.some((width, i) => width !== viewportWidths[i])
      viewportWidths = widths
      const offset = Math.max(...scrollers.map(el => el.scrollLeft))
      for (const [i, scroller] of scrollers.entries()) {
        const gutter = scroller.querySelector<HTMLElement>('.cm-gutters')?.offsetWidth ?? 0
        scroller.style.setProperty('--review-gutter-width', gutter + 'px')
        scroller.style.setProperty('--review-visible-width', Math.max(0, scroller.clientWidth - gutter) + 'px')
        if (resized) contents[i]!.style.minWidth = ''
      }
      if (split) {
        // Allow either scrollbar to reach the longest line in the pair.
        const overflow = Math.max(...scrollers.map(el => el.scrollWidth - el.clientWidth))
        contents.forEach((el, i) => {
          const gutter = scrollers[i]!.querySelector<HTMLElement>('.cm-gutters')?.offsetWidth ?? 0
          const width = Math.max(0, widths[i]! - gutter) + overflow + 'px'
          if (el.style.minWidth !== width) el.style.minWidth = width
        })
        if (resized) scrollers.forEach(el => { el.scrollLeft = offset })
      }
    }
    const sizes = new ResizeObserver(update)
    scrollers.forEach(el => sizes.observe(el))
    contents.forEach(el => sizes.observe(el))
    const comments = new ResizeObserver(() => {
      for (const { host, spacer } of pairs) spacer.style.height = host.getBoundingClientRect().height + 'px'
    })
    pairs.forEach(({ host }) => comments.observe(host))
    const sync = (event: Event) => {
      const source = event.currentTarget as HTMLElement
      horizontalOffset.current = source.scrollLeft
      for (const other of scrollers) if (other !== source && other.scrollLeft !== source.scrollLeft) other.scrollLeft = source.scrollLeft
    }
    update()
    scrollers.forEach(el => {
      el.scrollLeft = horizontalOffset.current
      el.addEventListener('scroll', sync)
    })
    return () => {
      sizes.disconnect()
      comments.disconnect()
      scrollers.forEach(el => el.removeEventListener('scroll', sync))
    }
  }, [blocks, split, whitespace])
  return <div ref={container} className={'review-editors ' + (split ? 'review-split' : '')}>
    {rows.map((side, i) => <div className="review-editor-side" key={i}>
      {split && <div className="review-side-label">{i === 0 ? 'Before' : 'After'}</div>}
      <CodeSide rows={side} diff={diff} whitespace={whitespace} blocks={blocks[i]!} open={open} />
    </div>)}
    {anchors.map((anchor, i) => createPortal(items[i]!.content, anchor.host, anchor.comment.id))}
  </div>
}
