import { useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { EditorState, Text, type Range } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, gutter, keymap, WidgetType } from '@codemirror/view'
import type { FileDiff, ReviewComment } from '@shared/contract'
import { viewerExtensions } from '../editor/setup'
import { locateComment } from '../state/review'
import { rowsFor, type Row } from '../editor/reviewRows'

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

function CodeSide({ rows, diff, whitespace, anchors, open }: {
  rows: Row[]; diff: FileDiff; whitespace: boolean
  anchors: { comment: ReviewComment; host: HTMLElement }[]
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
    for (const { comment, host } of anchors) {
      const position = locateComment(comment, diff[comment.side])
      if (!position) continue
      const index = rows.findIndex(r => (r.side === comment.side && r.line === position.endLine) || (comment.side === 'before' && r.before === position.endLine))
      if (index >= 0) marks.push(Decoration.widget({ widget: new CommentWidget(host), block: true, side: 1 }).range(doc.line(index + 1).to))
    }
    const view = new EditorView({
      doc, parent: host.current!,
      extensions: [
        viewerExtensions(diff.path, whitespace), EditorState.readOnly.of(true),
        EditorView.decorations.of(Decoration.set(marks, true)),
        EditorView.theme({ '.cm-lineNumbers': { display: 'none' } }),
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
      view.destroy()
    }
  }, [rows, diff, whitespace, anchors])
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
      next.set(comment.id, host)
      return { comment, host }
    })
    hosts.current = next
    return entries
  }, [signature])
  const rows = useMemo(() => rowsFor(diff, split, collapse, anchors.map(a => a.comment)), [diff, split, collapse, anchors])
  return <div className={'review-editors ' + (split ? 'review-split' : '')}>
    {rows.map((side, i) => <div className="review-editor-side" key={i}>
      {split && <div className="review-side-label">{i === 0 ? 'Before' : 'After'}</div>}
      <CodeSide rows={side} diff={diff} whitespace={whitespace} anchors={anchors} open={open} />
    </div>)}
    {anchors.map((anchor, i) => createPortal(items[i]!.content, anchor.host, anchor.comment.id))}
  </div>
}
