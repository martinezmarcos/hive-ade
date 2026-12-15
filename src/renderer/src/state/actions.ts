import { bindingsFor, formatChord, KEYBINDINGS, type ActionId } from '@shared/contract'
import { hive } from '../api'
import { ask } from '../components/Dialogs'
import { openFind } from '../terminal/find'
import { pasteClipboard, screens } from '../terminal/session'
import { data, run, updateUi } from './data'
import {
  activate,
  addTerminal,
  canReopen,
  closePanes,
  editTab,
  layoutFor,
  previousRecent,
  reopen,
  useLayouts
} from './layout'
import { createTree, navigate, removeTree, renameTree, select, selected, worktrees } from './projects'
import { equalize, leaves, nextTerminalTab } from './tree'

export function hint(action: ActionId, digit?: number) {
  const { settings, system } = data(),
    platform = system?.platform ?? 'linux'
  return [
    KEYBINDINGS[action].title,
    ...bindingsFor(action, platform, settings.shortcuts.overrides).map((k) =>
      formatChord(digit ? k.replace(/[1-9]$/, String(digit)) : k, platform)
    )
  ].join(' · ')
}
export async function confirmClose(paneOnly: boolean, tabId?: string) {
  const id = selected()?.id
  if (!id) return
  const layout = layoutFor(id),
    tab = layout?.tabs.find((t) => t.id === (tabId ?? layout.activeTabId))
  if (!tab) return
  const panes = leaves(tab.root).filter((p) => !paneOnly || p.id === tab.activePaneId)
  const running = panes.some(
    (p) =>
      p.content.kind === 'terminal' &&
      data().terminals.some(
        (t) => p.content.kind === 'terminal' && t.id === p.content.terminalId && t.exitCode === null
      )
  )
  if (
    data().settings.general.confirmCloseRunning &&
    running &&
    !(await ask({
      title: paneOnly ? 'Close pane?' : 'Close tab?',
      message: 'Closing will end the running session' + (panes.length > 1 ? 's.' : '.'),
      submit: 'Close',
      danger: true
    }))
  )
    return
  await closePanes(id, tab, paneOnly ? tab.activePaneId : undefined)
}
function cycle<T>(list: T[], index: number, step: number) {
  return list[(index + step + list.length) % list.length]
}
export function action(key: ActionId, digit: number | null = null): boolean {
  const { ui, settings, projects } = data()
  if (!ui) return false
  const w = selected(),
    project = projects.find((p) => p.id === w?.projectId)
  const trees = worktrees()
  switch (key) {
    case 'sidebar.left':
      updateUi({ leftSidebar: { ...ui.leftSidebar, open: !ui.leftSidebar.open } })
      return true
    case 'sidebar.right':
      updateUi({ rightSidebar: { ...ui.rightSidebar, open: !ui.rightSidebar.open } })
      return true
    case 'sidebar.git':
    case 'sidebar.explorer':
    case 'sidebar.search':
      updateUi({
        rightSidebar: {
          ...ui.rightSidebar,
          open: true,
          view: key === 'sidebar.git' ? 'git' : key === 'sidebar.search' ? 'search' : 'explorer'
        }
      })
      return true
    case 'sidebar.focusList':
      updateUi({ leftSidebar: { ...ui.leftSidebar, open: true } })
      requestAnimationFrame(() =>
        (
          document.querySelector<HTMLElement>('.tree-select[aria-current="true"]') ??
          document.querySelector<HTMLElement>('.project-name')
        )?.focus()
      )
      return true
    case 'projects.toggleCollapse': {
      const collapsed = projects.some((p) => !p.collapsed)
      run(
        Promise.all(
          projects.filter((p) => p.collapsed !== collapsed).map((p) => hive.projects.update(p.id, { collapsed }))
        )
      )
      return true
    }
    case 'zoom.in':
    case 'zoom.out':
    case 'zoom.reset':
      updateUi({
        zoom:
          key === 'zoom.reset'
            ? 1
            : Math.max(0.7, Math.min(1.6, Math.round((ui.zoom + (key === 'zoom.in' ? 0.1 : -0.1)) * 10) / 10))
      })
      return true
    case 'worktree.create':
      if (project?.isGitRepo) run(createTree(project))
      return !!project?.isGitRepo
    case 'worktree.rename':
      if (w) run(renameTree(w))
      return !!w
    case 'worktree.delete':
      if (w && !w.isPrimary) run(removeTree(w))
      return !!w && !w.isPrimary
    case 'worktree.next':
    case 'worktree.previous':
    case 'worktree.select': {
      const next =
        key === 'worktree.select'
          ? trees[(digit ?? 0) - 1]
          : cycle(
              trees,
              trees.findIndex((t) => t.id === w?.id),
              key === 'worktree.next' ? 1 : -1
            )
      if (next) select(next.id)
      return true
    }
    case 'worktree.back':
    case 'worktree.forward':
      navigate(key === 'worktree.back' ? -1 : 1)
      return true
  }
  if (!w) return false
  const id = w.id,
    layout = layoutFor(id)
  if (!layout) return false
  if (key === 'tab.newTerminal' || key === 'tab.newAgent') {
    const agent = key === 'tab.newAgent' ? settings.agents.default : 'none'
    if (agent !== 'none' && !settings.agents[agent].enabled) return false
    run(addTerminal(id, agent === 'none' ? null : agent))
    return true
  }
  if (key === 'tab.reopen' && canReopen(id)) {
    run(reopen(id))
    return true
  }
  const index = layout.tabs.findIndex((t) => t.id === layout.activeTabId),
    tab = layout.tabs[index]
  if (!tab) return false
  const panes = leaves(tab.root),
    paneIndex = panes.findIndex((p) => p.id === tab.activePaneId),
    content = panes[paneIndex]?.content
  const term = content?.kind === 'terminal' ? screens.get(content.terminalId) : undefined
  switch (key) {
    case 'tab.close':
    case 'terminal.closePane':
      run(confirmClose(key === 'terminal.closePane'))
      break
    case 'tab.rename':
      run(
        ask({
          title: 'Rename tab',
          submit: 'Save',
          fields: [{ name: 'title', label: 'Tab title', value: tab.customTitle ?? '', optional: true }]
        }).then((v) => {
          if (v) editTab(id, tab.id, (t) => ({ ...t, customTitle: v.title!.trim() || null }))
        })
      )
      break
    case 'tab.nextTerminal':
    case 'tab.previousTerminal': {
      const next = nextTerminalTab(layout.tabs, index, key === 'tab.nextTerminal' ? 1 : -1)
      if (next) activate(id, next.id)
      break
    }
    case 'tab.select':
    case 'tab.recent':
    case 'tab.next':
    case 'tab.previous': {
      const next =
        key === 'tab.select'
          ? layout.tabs[(digit ?? 0) - 1]?.id
          : key === 'tab.recent'
            ? previousRecent(id)
            : cycle(layout.tabs, index, key === 'tab.next' ? 1 : -1)?.id
      if (next) activate(id, next)
      break
    }
    case 'terminal.nextPane':
    case 'terminal.previousPane': {
      const next = cycle(panes, paneIndex, key === 'terminal.nextPane' ? 1 : -1)
      if (next) activate(id, tab.id, next.id)
      break
    }
    case 'terminal.expandPane':
      useLayouts.setState((s) => ({ expanded: s.expanded === tab.id ? null : tab.id }))
      break
    case 'terminal.equalizePanes':
      editTab(id, tab.id, (t) => ({ ...t, root: equalize(t.root) }))
      break
    case 'terminal.splitRight':
    case 'terminal.splitDown':
      run(addTerminal(id, null, key === 'terminal.splitRight' ? 'row' : 'column'))
      break
    case 'terminal.copy':
      if (!term?.hasSelection()) return false
      run(hive.system.writeClipboard(term.getSelection()))
      break
    case 'terminal.paste':
      if (term) pasteClipboard.get(term)?.()
      break
    case 'terminal.selectAll':
      term?.selectAll()
      break
    case 'terminal.search':
      if (content?.kind === 'terminal') openFind.get(content.terminalId)?.()
      break
    case 'terminal.clear':
      term?.clear()
      if (content?.kind === 'terminal') run(hive.terminals.clear(content.terminalId))
      break
    default:
      return false
  }
  return true
}
