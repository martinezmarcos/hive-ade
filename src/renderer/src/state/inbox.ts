import { create } from 'zustand'
import { itemPrompt, type AgentId, type InboxItem, type InboxState, type Project } from '@shared/contract'
import { hive } from '../api'
import { serviceName } from '../components/ServiceMark'
import { data, report } from './data'
import { addTerminal } from './layout'
import { select } from './projects'

export const useInbox = create<InboxState & { loaded: boolean }>(() => ({
  connections: [], items: [], refreshing: false, refreshedAt: null, loaded: false
}))
export function connectInbox() {
  let live = true
  let seen = false
  const off = hive.on('inbox.changed', (state) => {
    seen = true
    useInbox.setState({ ...state, loaded: true })
  })
  hive.inbox.get().then((state) => {
    if (live && !seen) useInbox.setState({ ...state, loaded: true })
  }, report)
  return () => {
    live = false
    off()
  }
}

/** The project an item most likely belongs to: the one named like its repository. */
export function projectFor(item: InboxItem): Project | undefined {
  const name = item.place.split('/').at(-1)!.toLowerCase()
  const { projects, ui } = data()
  return (
    projects.find((p) => [p.name, p.path.split('/').at(-1)!].some((n) => n.toLowerCase() === name)) ??
    projects.find((p) => p.worktrees.some((w) => w.id === ui?.activeWorktreeId)) ??
    projects[0]
  )
}
export const branchFor = (item: Pick<InboxItem, 'key' | 'title'>) =>
  data().settings.git.branchPrefix +
  `${item.key} ${item.title}`
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-$/, '')

export const promptFor = (item: InboxItem, description: string, note: string) =>
  itemPrompt(['Work on this task.', note.trim()].filter(Boolean).join(' '), item, serviceName(item.provider), description)

export async function startWork(
  item: InboxItem,
  { project, worktreeId, agentId, prompt }: { project: Project; worktreeId: string | null; agentId: AgentId; prompt: string }
) {
  let target = worktreeId
  if (!target) {
    const name = branchFor(item)
    // Starting the same item again goes on where it was left.
    const before = project.worktrees.find((w) => w.branch === name)
    target = (before ?? (await hive.worktrees.create({ projectId: project.id, name: name.split('/').at(-1)!, branch: name, baseRef: null }))).id
    if (project.collapsed) await hive.projects.update(project.id, { collapsed: false })
  }
  select(target)
  await addTerminal(target, agentId, undefined, prompt)
}
