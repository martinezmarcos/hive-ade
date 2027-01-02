import { LoadNote } from './LoadNote'
import { useEffect, useMemo, useRef } from 'react'
import { create } from 'zustand'
import { HiveError, type FileEntry, type Worktree } from '@shared/contract'
import { hive } from '../api'
import { hint } from '../state/actions'
import { settingsWrites, run, useData } from '../state/data'
import { isDirty } from '../state/docs'
import { pathStatuses, STATUS_LETTER, useGit } from '../state/git'
import { closeDeleted, openContent, renameInTabs, useLayouts } from '../state/layout'
import { leaves } from '../state/tree'
import { ask } from './Dialogs'
import { baseName, dirName, FileMark, fullPath } from './FileMark'
import { Icon, Tool } from './Icons'
import { openMenu } from './Menu'
import { ScrollArea } from './ScrollArea'

/** Folders read so far and which are open, per worktree. Kept while the panel is closed. */
type Tree = { folders: Record<string, FileEntry[]>; open: string[]; cursor: string | null; errors: Record<string, string> }
const EMPTY: Tree = { folders: {}, open: [], cursor: null, errors: {} }
export const useTrees = create<Record<string, Tree>>(() => ({}))
const treeOf = (id: string) => useTrees.getState()[id] ?? EMPTY
const patch = (id: string, change: Partial<Tree>) => useTrees.setState({ [id]: { ...treeOf(id), ...change } })
const turns = new Map<string, number>()

async function read(id: string, folder: string) {
  const key = id + '\0' + folder
  const turn = (turns.get(key) ?? 0) + 1
  turns.set(key, turn)
  try {
    const entries = await hive.files.list(id, folder)
    if (turns.get(key) !== turn) return
    const { [folder]: _resolved, ...errors } = treeOf(id).errors
    patch(id, { folders: { ...treeOf(id).folders, [folder]: entries }, errors })
  } catch (error) {
    if (turns.get(key) !== turn) return
    if (folder && error instanceof HiveError && error.code === 'not-found') {
      const { [folder]: _gone, ...folders } = treeOf(id).folders
      const { [folder]: _resolved, ...errors } = treeOf(id).errors
      patch(id, { errors, folders, open: treeOf(id).open.filter((p) => p !== folder) })
      void read(id, dirName(folder))
    } else patch(id, { errors: { ...treeOf(id).errors, [folder]: error instanceof Error ? error.message : String(error) } })
  }
}
function toggle(id: string, folder: string, open = !treeOf(id).open.includes(folder)) {
  const rest = treeOf(id).open.filter((p) => p !== folder)
  patch(id, { open: open ? [...rest, folder] : rest })
  if (open) void read(id, folder)
}

async function createEntry(id: string, folder: string, kind: 'file' | 'folder') {
  const values = await ask({
    title: 'New ' + kind,
    message: folder ? 'In ' + folder : undefined,
    submit: 'Create',
    fields: [{ name: 'name', label: 'Name' }]
  })
  const name = values?.name!.trim().replace(/^\/+|\/+$/g, '')
  if (!name) return
  const path = (folder ? folder + '/' : '') + name
  if (kind === 'file') await hive.files.write(id, path, '', null)
  else await hive.files.createFolder(id, path)
  if (folder) toggle(id, folder, true)
  else void read(id, '')
  if (kind === 'file') await openContent(id, { kind: 'file', path }, { keep: true })
}
async function rename(id: string, path: string) {
  const values = await ask({
    title: 'Rename ' + baseName(path),
    submit: 'Rename',
    fields: [{ name: 'name', label: 'Name', value: baseName(path) }]
  })
  const name = values?.name!.trim()
  if (!name || name === baseName(path)) return
  const to = [dirName(path), name].filter(Boolean).join('/')
  await hive.files.rename(id, path, to)
  renameInTabs(id, path, to)
}
async function trash(id: string, path: string) {
  const name = baseName(path)
  if (!(await ask({ title: 'Delete ' + name + '?', message: 'It goes to the trash.', submit: 'Delete', danger: true })))
    return
  await hive.files.trash(id, path)
  closeDeleted(id, path)
}
/** What each system calls its file manager. */
const FILE_MANAGER = { win32: 'File Explorer', darwin: 'Finder', linux: 'file manager' }
const copy = (text: string) => run(hive.system.writeClipboard(text))

/** Runs an explorer shortcut on the highlighted row. */
export function explorerAction(w: Worktree, key: 'delete' | 'copyPath' | 'copyRelativePath') {
  const path = treeOf(w.id).cursor
  if (!path) return false
  if (key === 'delete') run(trash(w.id, path))
  else copy(key === 'copyPath' ? fullPath(w.path, path) : path)
  return true
}

type Row = { entry: FileEntry; depth: number; open: boolean }
export function Explorer({ w }: { w: Worktree }) {
  const id = w.id
  const tree = useTrees((s) => s[id] ?? EMPTY)
  const status = useGit((s) => s[id]?.status)
  const showIgnored = useData((s) => s.settings.general.showIgnoredFiles)
  const manager = FILE_MANAGER[useData((s) => s.system?.platform ?? 'linux')]
  const marks = useMemo(() => pathStatuses(status), [status])
  const list = useRef<HTMLDivElement>(null)
  const active = useLayouts((s) => {
    const layout = s.byId[id]
    const tab = layout?.tabs.find((t) => t.id === layout.activeTabId)
    const content = tab && leaves(tab.root).find((p) => p.id === tab.activePaneId)?.content
    return content && 'path' in content ? content.path : null
  })
  useEffect(() => {
    const off = hive.on('files.changed', ({ worktreeId, paths }) => {
      if (worktreeId !== id) return
      const known = treeOf(id).folders
      const touched = new Set(paths.length ? paths.map(dirName) : Object.keys(known))
      for (const folder of touched) if (!folder || known[folder] || treeOf(id).open.includes(folder)) void read(id, folder)
    })
    for (const folder of ['', ...treeOf(id).open]) void read(id, folder)
    return off
  }, [id])
  useEffect(() => {
    if (active) patch(id, { cursor: active })
  }, [id, active])

  const rows: Row[] = []
  const walk = (folder: string, depth: number) => {
    for (const entry of tree.folders[folder] ?? []) {
      if (entry.ignored && !showIgnored) continue
      const open = entry.kind === 'directory' && tree.open.includes(entry.path)
      rows.push({ entry, depth, open })
      if (open) walk(entry.path, depth + 1)
    }
  }
  walk('', 0)
  const focus = (path: string) => {
    patch(id, { cursor: path })
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus()
    )
  }
  const open = (entry: FileEntry, keep: boolean) => {
    patch(id, { cursor: entry.path })
    if (entry.kind === 'directory') toggle(id, entry.path)
    else run(openContent(id, { kind: 'file', path: entry.path }, { keep }))
  }
  const menu = (entry: FileEntry | null) => {
    const folder = !entry ? '' : entry.kind === 'directory' ? entry.path : dirName(entry.path)
    return (
      <>
        <button onClick={() => run(createEntry(id, folder, 'file'))}>New file</button>
        <button onClick={() => run(createEntry(id, folder, 'folder'))}>New folder</button>
        {!entry && <button onClick={() => run(hive.files.reveal(id, ''))}>Open in {manager}</button>}
        {entry && (
          <>
            <hr />
            <button title={hint('explorer.copyPath')} onClick={() => copy(fullPath(w.path, entry.path))}>
              Copy path
            </button>
            <button title={hint('explorer.copyRelativePath')} onClick={() => copy(entry.path)}>
              Copy relative path
            </button>
            <button onClick={() => run(hive.files.reveal(id, entry.path))}>Show in {manager}</button>
            <hr />
            <button onClick={() => run(rename(id, entry.path))}>Rename</button>
            <button className="danger" title={hint('explorer.delete')} onClick={() => run(trash(id, entry.path))}>
              Delete
            </button>
          </>
        )}
      </>
    )
  }
  const cursor = rows.some((r) => r.entry.path === tree.cursor) ? tree.cursor : rows[0]?.entry.path
  return (
    <div className="explorer panel">
      <header className="panel-head">
        <strong title={w.path}>{w.name}</strong>
        <span className="spacer" />
        <Tool icon="add" title="New file" onClick={() => run(createEntry(id, '', 'file'))} />
        <Tool icon="folder" title="New folder" onClick={() => run(createEntry(id, '', 'folder'))} />
        <Tool
          icon="eye"
          title={hint('explorer.toggleHidden')}
          aria-pressed={showIgnored}
          onClick={() => run(settingsWrites.update({ general: { showIgnoredFiles: !showIgnored } }))}
        />
        <Tool icon="link" title={'Open in ' + manager} onClick={() => run(hive.files.reveal(id, ''))} />
      </header>
      {!tree.folders[''] && !tree.errors[''] && <LoadNote loading="Reading folder…" />}
      {Object.entries(tree.errors).filter(([folder]) => !folder || tree.open.includes(folder)).map(([folder, message]) =>
        <LoadNote key={folder} failure={{ message, retry: () => void read(id, folder) }} />
      )}
      <ScrollArea className="panel-scroll" containerRef={list}>
        <div
          role="tree"
          aria-label="Files"
          className="file-tree"
          onContextMenu={(e) => {
            if (e.target === e.currentTarget) openMenu(e, menu(null))
          }}
          onKeyDown={(e) => {
            const index = rows.findIndex((r) => r.entry.path === cursor)
            const row = rows[index]
            if (!row || e.ctrlKey || e.altKey || e.metaKey) return
            const { entry } = row
            let next: string | undefined
            if (e.key === 'ArrowDown') next = rows[index + 1]?.entry.path
            else if (e.key === 'ArrowUp') next = rows[index - 1]?.entry.path
            else if (e.key === 'Home') next = rows[0]!.entry.path
            else if (e.key === 'End') next = rows.at(-1)!.entry.path
            else if (e.key === 'ArrowRight') {
              if (entry.kind === 'directory' && !row.open) toggle(id, entry.path, true)
              else if (row.open) next = rows[index + 1]?.entry.path
            } else if (e.key === 'ArrowLeft') {
              if (row.open) toggle(id, entry.path, false)
              else next = dirName(entry.path) || undefined
            } else if (e.key === 'F2') run(rename(id, entry.path))
            else return
            e.preventDefault()
            if (next) focus(next)
          }}
        >
          {rows.map(({ entry, depth, open: isOpen }) => {
            const state = marks.files.get(entry.path)
            const folder = entry.kind === 'directory'
            return (
              <button
                key={entry.path}
                data-path={entry.path}
                role="treeitem"
                aria-level={depth + 1}
                aria-expanded={folder ? isOpen : undefined}
                aria-selected={entry.path === active}
                tabIndex={entry.path === cursor ? 0 : -1}
                className={
                  'file-row ' +
                  (state ?? (folder && marks.folders.has(entry.path) ? 'touched' : '')) +
                  (entry.ignored ? ' ignored' : '')
                }
                style={{ paddingLeft: 10 + depth * 13 }}
                title={entry.path}
                onClick={() => open(entry, false)}
                onDoubleClick={() => {
                  if (!folder) open(entry, true)
                }}
                onContextMenu={(e) => {
                  patch(id, { cursor: entry.path })
                  openMenu(e, menu(entry))
                }}
              >
                <span className={'chevron ' + (isOpen ? 'open' : '')}>
                  {folder && <Icon name="chevron" size={12} />}
                </span>
                {folder ? <Icon name={isOpen ? 'folderOpen' : 'folder'} size={15} /> : <FileMark path={entry.path} size={15} />}
                <span>{entry.name}</span>
                {isDirty(id, entry.path) && <i className="unsaved" />}
                {state && <b className="letter">{STATUS_LETTER[state]}</b>}
              </button>
            )
          })}
          {tree.folders[''] && !rows.length && <p className="panel-note">This folder is empty.</p>}
        </div>
      </ScrollArea>
    </div>
  )
}
