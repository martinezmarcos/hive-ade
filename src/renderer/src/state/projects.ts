import { HiveError, type Project, type Worktree } from '@shared/contract'
import { ask } from '../components/Dialogs'
import { hive } from '../api'
import { focusPage } from './browser'
import { data, updateUi } from './data'
import { docAt, docKey } from './docs'
import { activate, ensureTerminal, layoutFor, loadLayout } from './layout'
import { screens } from '../terminal/session'
import { leaves, reorder } from './tree'
import { showView } from './view'
import { parseSetup, setupSummary } from './worktreeSetup'

let history: string[] = []
let position = -1
export const worktrees = () => data().projects.flatMap((p) => p.worktrees)
export const selected = ({ projects, ui } = data()) =>
  projects.flatMap(p => p.worktrees).find(w => w.id === ui?.activeWorktreeId) ?? projects.find(p => p.worktrees.length)?.worktrees[0]
export function select(id: string) {
  showView('work')
  const previous = selected()?.id
  if (previous && previous !== id) {
    history = history.slice(0, position + 1)
    if (history.at(-1) !== previous) history.push(previous)
    history.push(id)
    position = history.length - 1
  }
  updateUi({ activeWorktreeId: id })
}
/** A click in the list means "work here", so there is a terminal waiting. */
export async function enter(id: string) {
  select(id)
  await ensureTerminal(id)
  // A pane that is only now appearing takes the keyboard by itself. One already there has to be told.
  focusPane(id)
}
/** Gives the keyboard to the active pane of a worktree, if it is the one on screen. */
export function focusPane(id: string) {
  const layout = selected()?.id === id ? layoutFor(id) : undefined
  const tab = layout?.tabs.find((t) => t.id === layout.activeTabId)
  const content = tab && leaves(tab.root).find((p) => p.id === tab.activePaneId)?.content
  if (content?.kind === 'terminal') screens.get(content.terminalId)?.focus()
  else if (content?.kind === 'file') docAt(docKey(id, content.path))?.view?.focus()
  else if (content?.kind === 'browser') focusPage(content.pageId)
}
/** Opens or folds a project. Opening goes to the worktree used last in it. */
export async function toggleProject(p: Project) {
  await hive.projects.update(p.id, { collapsed: !p.collapsed })
  if (!p.collapsed) return
  const ids = new Set(p.worktrees.map((w) => w.id))
  const here = selected()?.id
  const target = here && ids.has(here) ? here : (history.findLast((id) => ids.has(id)) ?? p.worktrees[0]?.id)
  if (target) await enter(target)
}
export function navigate(step: number) {
  for (let i = position + step; i >= 0 && i < history.length; i += step) {
    if (worktrees().some((w) => w.id === history[i])) {
      position = i
      showView('work')
      updateUi({ activeWorktreeId: history[i]! })
      return
    }
  }
}
export async function showSession(worktreeId: string, terminalId: string) {
  select(worktreeId)
  await loadLayout(worktreeId)
  for (const tab of layoutFor(worktreeId)!.tabs) {
    const pane = leaves(tab.root).find((p) => p.content.kind === 'terminal' && p.content.terminalId === terminalId)
    if (pane) {
      activate(worktreeId, tab.id, pane.id)
      screens.get(terminalId)?.focus()
      return
    }
  }
}
export async function addProject() {
  const path = await hive.system.pickFolder()
  if (path) {
    const project = await hive.projects.add(path)
    if (project.worktrees[0]) await enter(project.worktrees[0].id)
  }
}
export async function editWorktreeSetup(project: Project) {
  const current = data().projects.find(p => p.id === project.id) ?? project
  const values = await ask({
    title: 'Worktree setup',
    message: 'Files are copied from the main checkout only if Git does not track them. The command runs in a terminal of each new worktree.',
    submit: 'Save',
    fields: [
      { name: 'command', label: 'Command', multiline: true, optional: true, placeholder: 'npm ci', value: current.setup?.command },
      { name: 'copy', label: 'Files to copy (one per line)', multiline: true, optional: true, placeholder: '.env*', value: current.setup?.copy.join('\n') }
    ],
    onSubmit: async values => {
      await hive.projects.update(project.id, { setup: parseSetup(values.command!, values.copy!) })
    }
  })
  return values ? parseSetup(values.command!, values.copy!) : current.setup
}

export async function createTree(project: Project) {
  let setup = (data().projects.find(p => p.id === project.id) ?? project).setup
  let name = '', branch = data().settings.git.branchPrefix, base = ''
  let created: Worktree | undefined
  while (!created) {
    const values = await ask({
      title: 'Create worktree',
      submit: 'Create worktree',
      pendingLabel: 'Creating worktree…',
      message: setupSummary(setup),
      messageAction: setup?.command.trim() || setup?.copy.length ? 'Edit worktree setup…' : 'Configure worktree setup…',
      fields: [
        { name: 'name', label: 'Worktree name', value: name },
        { name: 'branch', label: 'Branch', value: branch },
        { name: 'base', label: 'Base reference (optional)', optional: true, value: base }
      ],
      onSubmit: async values => {
        created = await hive.worktrees.create({
          projectId: project.id,
          name: values.name!.trim(),
          branch: values.branch!.trim(),
          baseRef: values.base?.trim() || null
        })
      }
    })
    if (!values) return
    if (values.choice === 'messageAction') {
      name = values.name!
      branch = values.branch!
      base = values.base!
      setup = await editWorktreeSetup(project)
    }
  }
  if (project.collapsed) await hive.projects.update(project.id, { collapsed: false })
  await enter(created.id)
}
export async function renameTree(w: Worktree) {
  const values = await ask({
    title: 'Rename worktree',
    message: 'Only the name shown in Hive changes. Leave it empty to use the folder name.',
    submit: 'Save',
    fields: [{ name: 'name', label: 'Name', value: w.name, optional: true }]
  })
  if (values) await hive.worktrees.rename(w.id, values.name!.trim())
}
export async function removeTree(w: Worktree) {
  if (
    w.isPrimary ||
    !(await ask({
      title: 'Remove ' + w.name + '?',
      message: 'Its branch will be kept.',
      submit: 'Remove worktree',
      danger: true
    }))
  )
    return
  try {
    await hive.worktrees.remove(w.id, { force: false })
  } catch (error) {
    if (!(error instanceof HiveError && error.code === 'dirty')) throw error
    if (
      await ask({
        title: 'Discard uncommitted changes?',
        message: error.message,
        submit: 'Force removal',
        danger: true
      })
    )
      await hive.worktrees.remove(w.id, { force: true })
  }
}
export async function editProject(p: Project, field: 'name' | 'color') {
  const color = field === 'color'
  const values = await ask({
    title: color ? 'Set project colour' : 'Rename project',
    submit: 'Save',
    fields: [
      {
        name: field,
        label: color ? 'Colour' : 'Name',
        value: color ? (p.color ?? data().settings.appearance.accent) : p.name,
        type: color ? 'color' : 'text'
      }
    ]
  })
  if (values) await hive.projects.update(p.id, { [field]: values[field]!.trim() })
}
/** Without a name, it asks for a new one. */
export async function moveToFolder(p: Project, folder?: string | null) {
  if (folder !== undefined) {
    await hive.projects.update(p.id, { folder })
    return
  }
  await ask({
    title: 'New folder',
    message: p.name + ' will be in it. Nothing moves on disk.',
    submit: 'Create folder',
    fields: [{ name: 'name', label: 'Name' }],
    onSubmit: async (values) => {
      const name = values.name!.trim()
      await hive.projects.update(p.id, { folder: name })
      // One with this name may have been closed when its last project left.
      const closed = data().ui?.closedFolders
      if (closed?.includes(name)) updateUi({ closedFolders: closed.filter((f) => f !== name) })
    }
  })
}
/** Drops a project where another one is, in its folder too. */
export async function dropProject(id: string, onto: Project) {
  const { projects } = data()
  const project = projects.find((p) => p.id === id)
  if (!project || id === onto.id) return
  const order = reorder(projects, id, onto.id).map((p) => p.id)
  if ((project.folder ?? null) !== (onto.folder ?? null)) await hive.projects.update(id, { folder: onto.folder ?? null })
  await hive.projects.reorder(order)
}
export function toggleFolder(name: string) {
  const closed = data().ui?.closedFolders ?? []
  const known = new Set(data().projects.map((p) => p.folder))
  updateUi({ closedFolders: closed.includes(name) ? closed.filter((f) => f !== name) : [...closed.filter((f) => known.has(f)), name] })
}
const inside = (folder: string) => data().projects.filter((p) => p.folder === folder)
export async function renameFolder(folder: string) {
  await ask({
    title: 'Rename folder',
    submit: 'Save',
    fields: [{ name: 'name', label: 'Name', value: folder }],
    onSubmit: async (values) => {
      const name = values.name!.trim()
      if (name === folder) return
      for (const p of inside(folder)) await hive.projects.update(p.id, { folder: name })
      const closed = data().ui?.closedFolders ?? []
      if (closed.includes(folder)) updateUi({ closedFolders: [...closed.filter((f) => f !== folder && f !== name), name] })
    }
  })
}
/** Its projects stay in the list, in the same order. */
export async function ungroup(folder: string) {
  for (const p of inside(folder).reverse()) await hive.projects.update(p.id, { folder: null })
}
export async function removeProject(p: Project) {
  if (
    await ask({
      title: 'Remove ' + p.name + '?',
      message: 'Hive will forget this project and its sessions. Your files will stay on disk.',
      submit: 'Remove project',
      danger: true
    })
  )
    await hive.projects.remove(p.id)
}
