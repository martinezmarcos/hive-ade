import { LoadNote } from './LoadNote'
import { useEffect, useMemo, useRef, useState } from 'react'
import { goToNextChunk, goToPreviousChunk, MergeView, unifiedMergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { DiffSource, FileDiff } from '@shared/contract'
import { hive } from '../api'
import { viewerExtensions } from '../editor/setup'
import { settingsWrites, run, useData } from '../state/data'
import { diffViews, attachView, docAt, docKey, openDoc, previews, reloadDoc, saveDoc, setPreview, textOf, useDocs } from '../state/docs'
import { keepTab, openContent } from '../state/layout'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { Icon, Tool } from './Icons'
import { ImageView } from './Image'
import { Markdown } from './Markdown'
import { PathLine, size } from './PathLine'

function Code({ id, focused }: { id: string; focused: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => attachView(id, host.current!), [id])
  useEffect(() => {
    if (focused && !document.querySelector('dialog[open]')) docAt(id)?.view?.focus()
  }, [focused, id])
  return <div ref={host} className="code" />
}
export function FilePane({
  worktree,
  path,
  tabId,
  focused
}: {
  worktree: string
  path: string
  tabId: string
  focused: boolean
}) {
  const id = docKey(worktree, path)
  const doc = useDocs((s) => s[id])
  useEffect(() => openDoc(worktree, path), [worktree, path])
  useEffect(() => {
    if (doc?.dirty) keepTab(worktree, tabId)
  }, [doc?.dirty, worktree, tabId])
  const kind = doc?.kind === 'text' ? previews(path) : null
  const reading = !!kind && !!doc?.preview
  const drawing = useMemo(
    () => (kind === 'svg' && reading ? (void doc?.version, new Blob([textOf(id)], { type: 'image/svg+xml' })) : null),
    [kind, reading, id, doc?.version]
  )
  const image = doc?.image ?? drawing
  const extras = (
    <>
      {doc?.readOnly && <small>Read only</small>}
      {doc?.dirty && <small>Unsaved</small>}
      {kind && (
        <SegmentedControl className="segments" aria-label="Show the file as" value={reading ? 'preview' : 'edit'} onValueChange={(v) => v && setPreview(id, v === 'preview')}>
          <SegmentedControlIndicator className="segment-mark" />
          <SegmentedControlItem value="preview">Preview</SegmentedControlItem>
          <SegmentedControlItem value="edit">Edit</SegmentedControlItem>
        </SegmentedControl>
      )}
    </>
  )
  if (image && !doc?.stale) return <ImageView path={path} blob={image}>{extras}</ImageView>
  return (
    <>
      <PathLine path={path}>{extras}</PathLine>
      {doc?.stale && (
        <div className="notice" role="alert">
          <span>
            {doc.stale === 'deleted'
              ? 'This file was deleted on disk.'
              : 'This file changed on disk while you had unsaved edits.'}
          </span>
          {doc.stale === 'changed' && <button onClick={() => reloadDoc(id)}>Load from disk</button>}
          <button onClick={() => run(saveDoc(id, true))}>
            {doc.stale === 'deleted' ? 'Save it again' : 'Keep mine'}
          </button>
        </div>
      )}
      {!doc || doc.kind === 'loading' ? (
        <div className="empty quiet">Opening…</div>
      ) : reading && kind === 'markdown' ? (
        <Markdown id={id} worktree={worktree} path={path} version={doc.version} focused={focused} />
      ) : doc.kind === 'text' ? (
        <Code id={id} focused={focused} />
      ) : (
        <div className="empty">
          <Icon name="file" size={26} />
          <p>
            {doc.kind === 'error'
              ? doc.message
              : doc.kind === 'binary'
                ? `This is not a text file (${size(doc.size)}).`
                : `This file is too large to open here (${size(doc.size)}).`}
          </p>
          {doc.kind === 'error' && <button onClick={() => reloadDoc(id)}>Retry</button>}
        </div>
      )}
    </>
  )
}

function DiffView({ diff, pane, sideBySide }: { diff: FileDiff; pane: string; sideBySide: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const scroll = useRef(0)
  const whitespace = useData((s) => s.settings.git.showWhitespace)
  useEffect(() => {
    const extensions = [
      viewerExtensions(diff.path, whitespace),
      EditorState.readOnly.of(true),
      EditorView.editable.of(false)
    ]
    const collapse = { margin: 3, minSize: 6 }
    let view: EditorView, scroller: HTMLElement, destroy: () => void
    if (sideBySide) {
      const merge = new MergeView({
        a: { doc: diff.before, extensions },
        b: { doc: diff.after, extensions },
        parent: host.current!,
        collapseUnchanged: collapse
      })
      view = merge.b
      scroller = merge.dom
      destroy = () => merge.destroy()
    } else {
      view = new EditorView({
        doc: diff.after,
        parent: host.current!,
        extensions: [
          extensions,
          unifiedMergeView({ original: diff.before, mergeControls: false, collapseUnchanged: collapse })
        ]
      })
      scroller = view.scrollDOM
      destroy = () => view.destroy()
    }
    diffViews.set(pane, view)
    scroller.scrollTop = scroll.current
    const onScroll = () => (scroll.current = scroller.scrollTop)
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (diffViews.get(pane) === view) diffViews.delete(pane)
      destroy()
    }
  }, [diff, sideBySide, whitespace, pane])
  return <div ref={host} className={'code diff ' + (sideBySide ? 'side-by-side' : '')} />
}
const SOURCE = { unstaged: 'Changes', staged: 'Staged', commit: 'Commit', since: 'Since' }
export function DiffPane({
  worktree,
  path,
  source,
  pane
}: {
  worktree: string
  path: string
  source: DiffSource
  pane: string
}) {
  const [attempt, retry] = useState(0)
  const [diff, setDiff] = useState<FileDiff | null>(null)
  const [error, setError] = useState('')
  const sideBySide = useData((s) => s.settings.git.diffView === 'side-by-side')
  const hash = 'hash' in source ? source.hash : ''
  useEffect(() => {
    let live = true
    const load = () =>
      hive.git.diff(worktree, path, source).then(
        (next) => {
          if (!live) return
          setError('')
          // Same text, same object: the view keeps its place.
          setDiff((old) => (old && old.before === next.before && old.after === next.after ? old : next))
        },
        (e) => live && setError(e.message)
      )
    const off = source.type === 'commit' ? [] : [
      hive.on('git.changed', (e) => void (e.worktreeId === worktree && load())),
      hive.on('files.changed', (e) => void (e.worktreeId === worktree && e.paths.includes(path) && load()))
    ]
    void load()
    return () => {
      live = false
      off.forEach((stop) => stop())
    }
  }, [worktree, path, source.type, hash, attempt])
  const step = (go: typeof goToNextChunk) => () => {
    const view = diffViews.get(pane)
    if (view) go(view)
  }
  const same = diff && !diff.binary && diff.before === diff.after
  return (
    <>
      <PathLine path={path}>
        <small>{hash ? SOURCE[source.type] + ' ' + hash.slice(0, 7) : SOURCE[source.type]}</small>
        <Tool icon="up" title="Previous change" onClick={step(goToPreviousChunk)} />
        <Tool icon="down" title="Next change" onClick={step(goToNextChunk)} />
        <Tool
          icon={sideBySide ? 'column' : 'row'}
          title={sideBySide ? 'Show inline' : 'Show side by side'}
          onClick={() => run(settingsWrites.update({ git: { diffView: sideBySide ? 'inline' : 'side-by-side' } }))}
        />
        <Tool
          icon="file"
          title="Open file"
          onClick={() => run(openContent(worktree, { kind: 'file', path }, { keep: true }))}
        />
      </PathLine>
      {error ? (
        <LoadNote failure={{ message: error, retry: () => retry(n => n + 1) }} />
      ) : !diff ? (
        <div className="empty quiet">Loading changes…</div>
      ) : diff.binary ? (
        <div className="empty">This file is binary or too large to compare.</div>
      ) : same ? (
        <div className="empty">No changes left here.</div>
      ) : (
        <DiffView diff={diff} pane={pane} sideBySide={sideBySide} />
      )}
    </>
  )
}
