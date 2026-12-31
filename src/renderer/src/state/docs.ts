import { create } from 'zustand'
import type { EditorState, Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { HiveError, type FileContent } from '@shared/contract'
import { hive } from '../api'
import { report } from './data'
import { lineBreakOf } from './text'

/**
 * Open files. They live outside React, so an unsaved edit survives switching tabs or worktrees.
 * `useDocs` has only what the UI shows about each one.
 */
type Doc = {
  worktreeId: string
  path: string
  state: EditorState | null
  saved: Text | null
  version: string | null
  view: EditorView | null
  scroll: number
  saving: boolean
  task: Promise<void>
  reveal: Reveal | null
  /** How far down the preview is. */
  previewScroll: number
}
export type Reveal = { line: number; column: number; length: number }
export type DocInfo = {
  kind: 'loading' | 'text' | 'image' | 'binary' | 'too-large' | 'error'
  size: number
  message: string
  readOnly: boolean
  dirty: boolean
  /** What happened on disk under unsaved edits. */
  stale: 'changed' | 'deleted' | null
  /** Shown as it reads and not as it is written. */
  preview: boolean
  /** Another one each time that the text comes from the disk. */
  version: string | null
  image: Blob | null
}
/** Files with something to see besides their text. */
export const previews = (path: string): 'markdown' | 'svg' | null =>
  /\.(md|markdown|mdx)$/i.test(path) ? 'markdown' : /\.svg$/i.test(path) ? 'svg' : null
/** The last choice of the user is where the next file starts. */
let reading = true

const docs = new Map<string, Doc>()
export const useDocs = create<Record<string, DocInfo>>(() => ({}))
export const docKey = (worktreeId: string, path: string) => worktreeId + '\0' + path
export const docAt = (key: string) => docs.get(key)
export const isDirty = (worktreeId: string, path: string) =>
  !!useDocs.getState()[docKey(worktreeId, path)]?.dirty
export const anyDirty = () => Object.values(useDocs.getState()).some((d) => d.dirty)

const keyOf = (doc: Doc) => docKey(doc.worktreeId, doc.path)
function info(doc: Doc, patch: Partial<DocInfo>) {
  const key = keyOf(doc)
  if (docs.get(key) !== doc) return
  const before = useDocs.getState()[key]
  if (before && Object.entries(patch).every(([k, v]) => before[k as keyof DocInfo] === v)) return
  useDocs.setState({
    [key]: {
      ...(before ?? { kind: 'loading', size: 0, message: '', readOnly: false, dirty: false, stale: null, preview: false, version: null, image: null }),
      ...patch
    }
  })
}
const current = (doc: Doc) => doc.view?.state ?? doc.state

export const diffViews = new Map<string, EditorView>()
let editor: typeof import('../editor/setup')

async function fill(doc: Doc, file: FileContent) {
  if (file.kind !== 'text') {
    const image = file.kind === 'image' ? file : null
    doc.state = doc.saved = null
    doc.version = image?.version ?? null
    info(doc, { kind: file.kind, size: file.size, dirty: false, stale: null, version: doc.version, image: image && new Blob([image.data], { type: image.type }) })
    return
  }
  const first = !doc.state
  editor ??= await import('../editor/setup')
  doc.state = editor.EditorState.create({
    doc: file.text,
    extensions: [
      editor.editorExtensions({ path: doc.path, readOnly: file.readOnly, lineBreak: lineBreakOf(file.text) }),
      editor.EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        info(doc, { dirty: !!doc.saved && !update.state.doc.eq(doc.saved) })
      })
    ]
  })
  doc.saved = doc.state.doc
  doc.version = file.version
  doc.view?.setState(doc.state)
  info(doc, {
    kind: 'text', readOnly: file.readOnly, dirty: false, stale: null, message: '', version: file.version, image: null,
    // An empty file is there to be written, and a place in the text needs the text.
    ...(first && previews(doc.path) ? { preview: reading && !!file.text.trim() && !doc.reveal } : {})
  })
}

export function openDoc(worktreeId: string, path: string) {
  const key = docKey(worktreeId, path)
  if (docs.has(key)) return
  const doc: Doc = {
    worktreeId,
    path,
    state: null,
    saved: null,
    version: null,
    view: null,
    scroll: 0,
    saving: false,
    task: Promise.resolve(),
    reveal: null,
    previewScroll: 0
  }
  docs.set(key, doc)
  info(doc, {})
  doc.task = reload(doc)
}
async function reload(doc: Doc) {
  try {
    await fill(doc, await hive.files.read(doc.worktreeId, doc.path))
    showReveal(doc)
  } catch (error) {
    info(doc, { kind: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
export function reloadDoc(key: string) {
  const doc = docs.get(key)
  if (doc) doc.task = doc.task.then(() => reload(doc))
}

/** Looks at the disk again. Clean files follow it; edited ones get a warning. */
async function check(doc: Doc) {
  if (doc.saving) return
  const key = keyOf(doc)
  let file: FileContent
  try {
    file = await hive.files.read(doc.worktreeId, doc.path)
  } catch (error) {
    if (error instanceof HiveError && error.code === 'not-found') {
      const { kind } = useDocs.getState()[key] ?? {}
      if (kind === 'text') info(doc, { stale: 'deleted' })
      else if (kind === 'image') {
        doc.version = null
        info(doc, { kind: 'error', message: error.message, image: null })
      }
      return
    }
    throw error
  }
  if (doc.saving || docs.get(key) !== doc) return
  const state = current(doc)
  // Drawing it again would lose the place of the user in it.
  if (file.kind === 'image' && file.version === doc.version) return
  if (file.kind !== 'text' || !state) {
    if (!isDirty(doc.worktreeId, doc.path)) await fill(doc, file)
    return
  }
  if (file.version === doc.version) return info(doc, { stale: null })
  const next = state.toText(file.text)
  if (isDirty(doc.worktreeId, doc.path) && !state.doc.eq(next)) return info(doc, { stale: 'changed' })
  // Replace only what differs, so the cursor and scroll stay where they were.
  const before = state.doc.toString()
  const after = next.toString()
  let start = 0
  while (start < before.length && before[start] === after[start]) start++
  let end = 0
  while (
    end < Math.min(before.length, after.length) - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++
  doc.saved = next
  doc.version = file.version
  if (start !== before.length || start !== after.length) {
    const change = { changes: { from: start, to: before.length - end, insert: after.slice(start, after.length - end) } }
    if (doc.view) doc.view.dispatch(change)
    else doc.state = state.update(change).state
  }
  info(doc, { dirty: false, stale: null, version: file.version })
}
function checkAll(match: (doc: Doc) => boolean) {
  for (const doc of docs.values()) if (match(doc)) doc.task = doc.task.then(() => check(doc)).catch(report)
}
export function watchDocs() {
  const off = [
    hive.on('files.changed', ({ worktreeId, paths }) => {
      const touched = new Set(paths)
      checkAll(
        (d) => d.worktreeId === worktreeId && (!paths.length || paths.some((p) => d.path === p || d.path.startsWith(p + '/')) || touched.has(d.path))
      )
    }),
    hive.on('git.changed', ({ worktreeId }) => checkAll((d) => d.worktreeId === worktreeId))
  ]
  return () => off.forEach((stop) => stop())
}

export function saveDoc(key: string, overwrite = false): Promise<void> {
  const doc = docs.get(key)
  if (!doc) return Promise.resolve()
  const work = doc.task.then(async () => {
    const state = current(doc)
    const shown = useDocs.getState()[keyOf(doc)]
    if (!state || !shown || shown.readOnly || (!shown.dirty && !shown.stale)) return
    doc.saving = true
    try {
      let version = doc.version
      if (overwrite) {
        const disk = await hive.files.read(doc.worktreeId, doc.path).catch((error) => {
          if (error instanceof HiveError && error.code === 'not-found') return null
          throw error
        })
        if (disk && disk.kind !== 'text') throw new HiveError('conflict', doc.path + ' is no longer a text file.')
        version = disk?.version ?? null
      }
      const result = await hive.files.write(doc.worktreeId, doc.path, state.sliceDoc(), version)
      doc.version = result.version
      doc.saved = state.doc
      info(doc, { dirty: !current(doc)!.doc.eq(state.doc), stale: null })
    } catch (error) {
      if (!(error instanceof HiveError && error.code === 'conflict') || overwrite) throw error
      info(doc, { stale: 'changed' })
      doc.saving = false
      await check(doc)
      // The disk may hold exactly what was typed. Only then is there nothing left to decide.
      if (useDocs.getState()[keyOf(doc)]?.stale) throw new HiveError('conflict', doc.path + ' was not saved. It changed on disk.')
    } finally {
      doc.saving = false
    }
  })
  doc.task = work.catch(() => {})
  return work
}

export function attachView(key: string, parent: HTMLElement) {
  const doc = docs.get(key)
  if (!doc?.state) return () => {}
  const view = new editor.EditorView({ state: doc.state, parent })
  doc.view = view
  view.scrollDOM.scrollTop = doc.scroll
  const onScroll = () => (doc.scroll = view.scrollDOM.scrollTop)
  view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })
  const frame = requestAnimationFrame(() => {
    if (doc.reveal) showReveal(doc)
    else view.scrollDOM.scrollTop = doc.scroll
  })
  return () => {
    cancelAnimationFrame(frame)
    view.scrollDOM.removeEventListener('scroll', onScroll)
    doc.state = view.state
    if (doc.view === view) doc.view = null
    view.destroy()
  }
}
function showReveal(doc: Doc) {
  const { view, reveal } = doc
  if (!view || !reveal) return
  doc.reveal = null
  const line = view.state.doc.line(Math.min(Math.max(1, reveal.line), view.state.doc.lines))
  const from = Math.min(line.from + reveal.column - 1, line.to)
  const range = editor.EditorSelection.range(from, Math.min(from + reveal.length, line.to))
  view.dispatch({ selection: range, effects: editor.EditorView.scrollIntoView(range, { y: 'center' }) })
  view.focus()
}
export function revealIn(key: string, reveal: Reveal) {
  const doc = docs.get(key)
  if (!doc) return
  doc.reveal = reveal
  info(doc, { preview: false })
  showReveal(doc)
}

export function setPreview(key: string, preview: boolean) {
  const doc = docs.get(key)
  if (!doc) return
  reading = preview
  info(doc, { preview })
}
/** What the editor has, saved or not. */
export function textOf(key: string): string {
  const doc = docs.get(key)
  return (doc && current(doc)?.sliceDoc()) ?? ''
}

export function dropDoc(worktreeId: string, path: string) {
  const key = docKey(worktreeId, path)
  docs.delete(key)
  useDocs.setState((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== key)), true)
}
/** Follows a rename of a file or of a folder above it. */
export function moveDocs(worktreeId: string, renamed: (path: string) => string) {
  for (const doc of [...docs.values()]) {
    const path = renamed(doc.path)
    if (doc.worktreeId !== worktreeId || path === doc.path) continue
    const before = useDocs.getState()[keyOf(doc)]
    dropDoc(worktreeId, doc.path)
    doc.path = path
    docs.set(keyOf(doc), doc)
    if (before) useDocs.setState({ [keyOf(doc)]: before })
  }
}
