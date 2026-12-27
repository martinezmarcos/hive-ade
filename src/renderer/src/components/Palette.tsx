import { teamSizeLabel } from '../state/harnessRules'
import { harnessesFor, useHarnesses } from '../state/harnesses'
import { LoadNote } from './LoadNote'
import type { LoadFailure } from '../state/snapshot'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { bindingsFor, formatChord, HiveError, KEYBINDINGS, type ActionId, type GitBranch } from '@shared/contract'
import { hive } from '../api'
import { action } from '../state/actions'
import { accountChoices } from '../state/accountRules'
import { useAccounts } from '../state/accounts'
import { data, run, useData } from '../state/data'
import { addTerminal, openContent } from '../state/layout'
import { terminalIdentity } from '../state/terminalIdentity'
import { showView } from '../state/view'
import { addProject, select, selected, showSession, worktrees } from '../state/projects'
import { AgentMark } from './AgentMark'
import { ask } from './Dialogs'
import { baseName, dirName, FileMark } from './FileMark'
import { Icon } from './Icons'
import { Picker, type Item } from './Picker'

type Mode = 'all' | 'files' | 'branches'
export const usePalette = create<{ mode: Mode | null }>(() => ({ mode: null }))
export const openPalette = (mode: Mode) => usePalette.setState({ mode })
const close = () => usePalette.setState({ mode: null })

const COMMANDS: ActionId[] = [
  'app.settings', 'inbox.open', 'board.open', 'automations.open', 'harnesses.open', 'accounts.open', 'stats.open',
  'worktree.create', 'worktree.rename', 'tab.reopen', 'tab.rename', 'terminal.splitRight', 'terminal.splitDown',
  'review.open', 'sidebar.explorer', 'sidebar.search', 'sidebar.git', 'sidebar.left', 'sidebar.right', 'explorer.toggleHidden',
  'zoom.in', 'zoom.out', 'zoom.reset'
]
export function keyNote(id: ActionId) {
  const { settings, system } = data()
  const platform = system?.platform ?? 'linux'
  const first = bindingsFor(id, platform, settings.shortcuts.overrides)[0]
  return first && formatChord(first, platform)
}
export const includes = (text: string, query: string) =>
  query.toLowerCase().split(/\s+/).every((word) => text.toLowerCase().includes(word))

export function useFiles(worktreeId: string | undefined, query: string, limit: number) {
  const [found, setFound] = useState<string[]>([])
  useEffect(() => {
    if (!worktreeId) return
    let live = true
    const timer = setTimeout(() => {
      hive.files.find(worktreeId, query, limit).then(
        (paths) => live && setFound(paths),
        () => live && setFound([])
      )
    }, 50)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [worktreeId, query, limit])
  return found
}
export const fileItem = (worktreeId: string, path: string, after?: () => void): Item => ({
  id: 'file:' + path,
  label: baseName(path),
  detail: dirName(path),
  group: 'Files',
  icon: <FileMark path={path} />,
  run: () => {
    after?.()
    run(openContent(worktreeId, { kind: 'file', path }, { keep: true }))
  }
})
export function sessionItems(worktreeId: string, after?: () => void): Item[] {
  const { agents, settings } = data()
  const order = agents
    .filter((a) => a.binaryPath && settings.agents[a.id].enabled)
    .sort((a, b) => Number(b.id === settings.agents.default) - Number(a.id === settings.agents.default))
  const { accounts } = useAccounts.getState()
  const start = (agent: (typeof agents)[number] | null, accountId?: string) => () => {
    after?.()
    showView('work')
    run(addTerminal(worktreeId, agent?.id ?? null, accountId ? { accountId } : {}))
  }
  return [
    { id: 'terminal', label: 'Terminal', group: 'Open', icon: <AgentMark />, note: keyNote('tab.newTerminal'), run: start(null) },
    ...order.flatMap((a): Item[] => {
      const choices = accountChoices(accounts, a.id)
      return (choices.length ? choices : [undefined]).map((account) => ({
        id: 'agent:' + a.id + (account ? ':' + account.id : ''),
        label: a.name,
        detail: account?.label,
        group: 'Open',
        icon: <AgentMark agent={a.id} />,
        note: a.id === settings.agents.default && (!account || account.active) ? keyNote('tab.newAgent') : undefined,
        run: start(a, account?.id)
      }))
    }),
    ...harnessesFor(worktreeId, useHarnesses.getState().harnesses, data()).flatMap(h => {
      const choices = accountChoices(accounts, 'claude')
      return (choices.length ? choices : [undefined]).map(account => ({
        id: 'harness:' + h.id + ':' + (account?.id ?? ''), label: 'New ' + h.name, group: 'Harnesses',
        detail: [teamSizeLabel(h), account?.label].filter(Boolean).join(' · ') || undefined, icon: <AgentMark agent="claude" />,
        run: () => { after?.(); showView('work'); run(addTerminal(worktreeId, 'claude', { harnessId: h.id, ...(account ? { accountId: account.id } : {}) })) }
      }))
    }),
    ...settings.general.quickCommands.map((entry, index) => ({
      id: `quick:${index}:${entry.id}`,
      label: entry.name,
      group: 'Quick commands',
      icon: <AgentMark />,
      run: () => {
        after?.()
        showView('work')
        run(addTerminal(worktreeId, null, { command: entry.command }))
      }
    }))
  ]
}

function Everything({ filesOnly }: { filesOnly: boolean }) {
  useHarnesses(s => s.harnesses)
  const [query, setQuery] = useState('')
  const { terminals, projects, agents } = useData()
  const w = selected()
  const files = useFiles(filesOnly || query ? w?.id : undefined, query, filesOnly ? 80 : 12)
  const items: Item[] = []
  if (!filesOnly) {
    if (w) items.push(...sessionItems(w.id, close).filter((i) => includes('new ' + i.label + ' ' + (i.detail ?? ''), query)))
    if (w) data().settings.general.openIn.forEach((entry, index) => {
      const label = 'Open in ' + entry.name
      if (includes(label, query)) items.push({ id: 'open-in:' + index, label, group: 'Worktree', icon: <Icon name="link" />,
        run: () => { close(); run(hive.worktrees.openIn(w.id, entry.name)) } })
    })
    for (const tree of worktrees()) {
      const project = projects.find((p) => p.id === tree.projectId)!.name
      if (includes(project + ' ' + tree.name + ' ' + tree.branch, query))
        items.push({
          id: 'tree:' + tree.id,
          label: tree.name,
          detail: [project !== tree.name && project, tree.branch].filter(Boolean).join(' · '),
          group: 'Worktrees',
          icon: <Icon name="branch" size={14} />,
          run: () => (close(), select(tree.id))
        })
    }
    for (const t of terminals) {
      const identity = terminalIdentity(t, agents)
      const title = identity.title ?? t.title
      if (query && (includes(title, query) || includes(t.title, query)))
        items.push({
          id: 'session:' + t.id,
          label: title,
          detail: worktrees().find((x) => x.id === t.worktreeId)?.name,
          group: 'Sessions',
          icon: <AgentMark agent={identity.agent} size={14} />,
          run: () => (close(), run(showSession(t.worktreeId, t.id)))
        })
    }
  }
  if (w && (filesOnly || query)) items.push(...files.map((path) => fileItem(w.id, path, close)))
  if (!filesOnly) {
    if (includes('Flow', query)) items.push({
      id: 'flow.open', label: 'Flow', group: 'Commands', icon: <Icon name="activity" size={14} />,
      run: () => (close(), showView('flow'))
    })
    for (const id of COMMANDS)
      if (includes(id === 'stats.open' ? 'Stats & usage' : KEYBINDINGS[id].title, query))
        items.push({
          id,
          label: id === 'stats.open' ? 'Stats & usage' : KEYBINDINGS[id].title,
          group: 'Commands',
          note: keyNote(id),
          icon: <Icon name="chevron" size={14} />,
          run: () => (close(), void action(id))
        })
    if (includes('Add project folder', query))
      items.push({
        id: 'add-project',
        label: 'Add project folder',
        group: 'Commands',
        icon: <Icon name="add" size={14} />,
        run: () => (close(), run(addProject()))
      })
  }
  return (
    <Picker
      autoFocus
      items={items}
      query={query}
      onQuery={setQuery}
      placeholder={filesOnly ? 'Go to file' : 'Search worktrees, sessions, files and commands'}
      empty={w || !filesOnly ? 'No matches.' : 'Open a project first.'}
    />
  )
}

function Branches({ worktreeId }: { worktreeId: string }) {
  const [query, setQuery] = useState('')
  const [branches, setBranches] = useState<GitBranch[] | null>(null)
  const busy = useRef(false)
  const [failure, setFailure] = useState<LoadFailure | null>(null)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let turn = 0
    const load = () => {
      const request = ++turn
      setFailure(null)
      void hive.git.branches(worktreeId).then(
        next => { if (turn === request) setBranches(next) },
        e => { if (turn === request) setFailure({ message: e.message, retry: () => retry(n => n + 1) }) }
      )
    }
    const off = hive.on('git.changed', e => { if (e.worktreeId === worktreeId) load() })
    load()
    return () => { turn++; off() }
  }, [worktreeId, attempt])
  if (failure && !branches) return <LoadNote failure={failure} />
  const go = (task: () => Promise<unknown>) => () => {
    if (busy.current) return
    busy.current = true
    run(
      task()
        .then(close)
        .catch((error) => {
          // The message sits behind the list otherwise.
          close()
          throw error
        })
        .finally(() => (busy.current = false))
    )
  }
  const locals = new Set(branches?.filter((b) => !b.isRemote).map((b) => b.name))
  const name = query.trim()
  const items: Item[] = (branches ?? [])
    .filter((b) => includes(b.name, query))
    // A remote branch that already has a local one would only repeat it.
    .filter((b) => !b.isRemote || !locals.has(b.name.slice(b.name.indexOf('/') + 1)))
    .map((b) => {
      const elsewhere = b.worktreeId && b.worktreeId !== worktreeId
      return {
        id: b.name,
        label: b.name,
        detail: b.isCurrent ? 'Current' : elsewhere ? 'Open in another worktree' : undefined,
        group: b.isRemote ? 'Remote' : 'Local',
        icon: <Icon name={b.isCurrent ? 'check' : 'branch'} size={14} />,
        run: b.isCurrent
          ? close
          : elsewhere
            ? () => (close(), select(b.worktreeId!))
            : go(() => hive.git.checkout(worktreeId, b.name)),
        extra:
          b.isRemote || b.isCurrent || b.worktreeId
            ? undefined
            : { icon: 'trash' as const, title: 'Delete ' + b.name, run: () => run(deleteBranch(worktreeId, b.name)) }
      }
    })
  if (name && branches && !branches.some((b) => b.name === name))
    items.push({
      id: ' create',
      label: 'Create branch ' + name,
      detail: 'from the current commit',
      group: 'New',
      icon: <Icon name="add" size={14} />,
      run: go(async () => {
        await hive.git.createBranch(worktreeId, name, null)
        await hive.git.checkout(worktreeId, name)
      })
    })
  return (
    <Picker
      autoFocus
      items={items}
      query={query}
      onQuery={setQuery}
      placeholder="Switch to a branch, or type a new name"
      empty={branches ? 'No branches yet.' : 'Loading branches…'}
    />
  )
}
async function deleteBranch(worktreeId: string, name: string) {
  close()
  if (!(await ask({ title: 'Delete ' + name + '?', submit: 'Delete branch', danger: true }))) return
  try {
    await hive.git.deleteBranch(worktreeId, name, { force: false })
  } catch (error) {
    if (!(error instanceof HiveError && error.code === 'dirty')) throw error
    const message = error.message + ' Deleting it loses them.'
    if (await ask({ title: 'Delete unmerged commits?', message, submit: 'Delete anyway', danger: true }))
      await hive.git.deleteBranch(worktreeId, name, { force: true })
  }
}

export function Palette() {
  const mode = usePalette((s) => s.mode)
  return mode && <PaletteDialog mode={mode} />
}
/** Apart from `Palette`, so it closes while still in the page. Only then does the browser give the focus back. */
function PaletteDialog({ mode }: { mode: NonNullable<ReturnType<typeof usePalette.getState>['mode']> }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const w = selected()
  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label={mode === 'branches' ? 'Branches' : 'Search'}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      {mode === 'branches' ? w && <Branches worktreeId={w.id} /> : <Everything key={mode} filesOnly={mode === 'files'} />}
    </dialog>
  )
}
