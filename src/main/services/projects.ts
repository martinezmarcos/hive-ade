import { grouped, inFolder } from '@shared/folders'
import { createHash, randomUUID } from 'node:crypto'
import { access, constants, cp, mkdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import { HiveError, type HiveApi, type Project, type Settings, type Worktree } from '@shared/contract'
import type { Emit } from './events'
import { git, GitError, parseWorktrees, readChanges, type WorktreeEntry } from './git'
import type { JsonFile } from './json-file'
import type { Env } from './shell-env'
import { checkLayout, checkFolder, checkSetup, type ProjectRecord, type State } from './state'

type Deps = {
  store: JsonFile<State>
  env: Promise<Env>
  settings: () => Settings
  emit: Emit
  /** Lets go of these worktrees: ends every terminal and waits for the processes. */
  closeTerminals: (worktreeIds: string[]) => Promise<void>
  /** Opens a terminal that runs the setup of a new worktree, and says which one. */
  runSetup?: (worktreeId: string, command: string) => Promise<string>
}

/** Stable across restarts and unique per folder. */
export const worktreeId = (path: string): string => `w-${createHash('sha256').update(path).digest('hex').slice(0, 16)}`

const CHECKS_AT_ONCE = 4
/** More than this is a pattern that caught `node_modules`, not files to copy. */
const MAX_COPIED = 5_000

export class Projects {
  private readonly live = new Map<string, { isGitRepo: boolean; worktrees: Worktree[] }>()
  private refreshing: Promise<void> | null = null
  private last = ''
  private readonly signatures = new Map<string, string>()

  constructor(private readonly deps: Deps) {}

  list(): Project[] {
    const names = this.deps.store.value.worktreeNames
    return this.deps.store.value.projects.map((record) => {
      const live = this.live.get(record.id) ?? { isGitRepo: false, worktrees: [this.describe(record, { path: record.path, branch: null }, true)] }
      return {
        ...record,
        isGitRepo: live.isGitRepo,
        worktrees: live.worktrees.map((w) => ({ ...w, name: names[w.id] ?? basename(w.path) }))
      }
    })
  }

  worktree(id: string): Worktree {
    const found = this.list().flatMap((p) => p.worktrees).find((w) => w.id === id)
    if (!found) throw new HiveError('not-found', 'That worktree no longer exists.')
    return found
  }

  /** Reads every project again and tells the window only when something differs. */
  refresh(): Promise<void> {
    this.refreshing ??= this.readAll().finally(() => (this.refreshing = null))
    return this.refreshing
  }

  private async readAll(): Promise<void> {
    const queue = [...this.deps.store.value.projects]
    await Promise.all(
      Array.from({ length: CHECKS_AT_ONCE }, async () => {
        for (let record = queue.shift(); record; record = queue.shift()) await this.read(record)
      })
    )
    this.publish()
  }

  /** Path and kind of a worktree, for the file and Git services. */
  locate(id: string): { path: string; isGitRepo: boolean } {
    const { path, projectId } = this.worktree(id)
    return { path, isGitRepo: this.live.get(projectId)?.isGitRepo ?? false }
  }

  /** Refreshes the counts of one worktree. Cheap enough to run on a timer. */
  async refreshWorktree(id: string): Promise<void> {
    const found = [...this.live.values()].find((p) => p.worktrees.some((w) => w.id === id))
    const target = found?.worktrees.find((w) => w.id === id)
    if (!found?.isGitRepo || !target) return
    const env = await this.deps.env
    const changes = await readChanges(env, target.path).catch(() => null)
    if (changes) {
      const { signature, branch, ...counts } = changes
      Object.assign(target, { changes: counts, branch })
      const seen = this.signatures.get(id)
      this.signatures.set(id, signature)
      if (seen !== undefined && seen !== signature) this.deps.emit('git.changed', { worktreeId: id })
    }
    this.publish()
  }

  private publish(): void {
    const projects = this.list()
    const next = JSON.stringify(projects)
    if (next === this.last) return
    this.last = next
    this.deps.emit('projects.changed', projects)
  }

  private describe(record: ProjectRecord, entry: WorktreeEntry, isPrimary: boolean): Worktree {
    return { id: worktreeId(entry.path), projectId: record.id, name: basename(entry.path), ...entry, isPrimary, changes: null }
  }

  private async read(record: ProjectRecord): Promise<void> {
    const env = await this.deps.env
    let entries: WorktreeEntry[] = []
    try {
      entries = await this.entries(record.path)
    } catch (error) {
      // Keep what we knew when git only hiccuped. A folder that is not a repository is a normal project.
      if (this.live.get(record.id)?.isGitRepo && !(error instanceof GitError && /not a git repository/i.test(error.stderr))) return
    }
    const isGitRepo = entries.length > 0
    const previous = new Map(this.live.get(record.id)?.worktrees.map((w) => [w.id, w]))
    const worktrees = isGitRepo
      ? await Promise.all(
          entries.map(async (entry, index) => {
            const described = this.describe(record, entry, index === 0)
            const changes = await readChanges(env, entry.path).then(
              ({ signature: _signature, branch: _branch, ...counts }) => counts,
              () => previous.get(described.id)?.changes ?? null
            )
            return { ...described, changes }
          })
        )
      : [this.describe(record, { path: record.path, branch: null }, true)]
    // The project may have been removed while git ran.
    if (this.deps.store.value.projects.some((p) => p.id === record.id)) this.live.set(record.id, { isGitRepo, worktrees })
  }

  /** Empty when the folder is inside a repository without being one of its checkouts. */
  private async entries(path: string): Promise<WorktreeEntry[]> {
    const env = await this.deps.env
    // Git writes `C:/code` where Windows says `C:\code`.
    const entries = parseWorktrees(await git(env, path, ['worktree', 'list', '--porcelain', '-z'])).map((entry) => ({ ...entry, path: normalize(entry.path) }))
    return entries.some((entry) => entry.path === path) ? entries : []
  }

  private async prepare(id: string, { path: from, setup }: Project, to: string): Promise<void> {
    const { command, copy } = setup!
    // Git finds them, so what it tracks stays as the branch has it. A nested repository ends in "/".
    const files = copy.length
      ? (await git(await this.deps.env, from, ['ls-files', '-z', '--others', '--', ...copy.map((path) => `:(glob)${path.replaceAll('\\', '/').replace(/\/+$/, '')}`)], { magic: true })
          .catch((error: unknown) => (console.error('[hive] could not read the files to copy', error), ''))).split('\0').filter((file) => file && !file.endsWith('/'))
      : []
    if (files.length > MAX_COPIED) console.error(`[hive] copied nothing to ${to}: ${files.length} files are too many`)
    else for (const file of files) {
      await cp(join(from, file), join(to, file), { force: false, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE })
        .catch((error: unknown) => console.error(`[hive] could not copy ${file}`, error))
    }
    if (!command.trim() || !this.deps.runSetup) return
    const terminalId = await this.deps.runSetup(id, command)
    // Before the window hears of the worktree, so it opens with this tab.
    const pane = randomUUID()
    const tab = { id: randomUUID(), customTitle: null, pinned: false, activePaneId: pane, root: { type: 'leaf' as const, id: pane, content: { kind: 'terminal' as const, terminalId } } }
    this.edit((s) => ({ layouts: { ...s.layouts, [id]: { tabs: [tab], activeTabId: tab.id } } }))
  }

  private edit(change: (state: State) => Partial<State>): void {
    const { store } = this.deps
    store.set({ ...store.value, ...change(store.value) })
  }

  private record(id: string): ProjectRecord {
    const found = this.deps.store.value.projects.find((p) => p.id === id)
    if (!found) throw new HiveError('not-found', 'That project no longer exists.')
    return found
  }

  readonly projectsApi: HiveApi['projects'] = {
    list: async () => {
      await this.refreshing
      return this.list()
    },
    add: async (input) => {
      if (typeof input !== 'string' || !isAbsolute(input)) throw new HiveError('invalid', 'Choose a folder.')
      let path: string
      try {
        path = await realpath(input)
        if (!(await stat(path)).isDirectory()) throw new Error('not a folder')
      } catch {
        throw new HiveError('not-found', `${input} is not a folder that can be opened.`)
      }
      // A linked worktree belongs to the project of its main checkout.
      path = (await this.entries(path).catch(() => []))[0]?.path ?? path
      let record = this.deps.store.value.projects.find((p) => p.path === path)
      if (!record) {
        const added: ProjectRecord = { id: `p-${randomUUID()}`, name: basename(path) || path, path, color: null, collapsed: false }
        record = added
        this.edit((s) => ({ projects: [...s.projects, added] }))
        await this.read(added)
        this.publish()
      }
      const { id } = record
      return this.list().find((p) => p.id === id)!
    },
    remove: async (id) => {
      const worktrees = this.list().find((p) => p.id === this.record(id).id)!.worktrees.map((w) => w.id)
      await this.deps.closeTerminals(worktrees)
      const keep = <T>(map: Record<string, T>) =>
        Object.fromEntries(Object.entries(map).filter(([key]) => !worktrees.includes(key)))
      this.edit((s) => ({
        projects: s.projects.filter((p) => p.id !== id),
        layouts: keep(s.layouts),
        worktreeNames: keep(s.worktreeNames)
      }))
      this.live.delete(id)
      this.publish()
    },
    update: async (id, patch) => {
      this.record(id)
      const name = patch.name?.trim()
      if (patch.name !== undefined && !name) throw new HiveError('invalid', 'A project needs a name.')
      const setup = patch.setup && checkSetup(patch.setup)
      if (patch.color && !/^#[0-9a-f]{6}$/i.test(patch.color)) throw new HiveError('invalid', 'That color is not valid.')
      const folder = patch.folder === undefined || patch.folder === null ? patch.folder : checkFolder(patch.folder)
      this.edit((s) => ({
        projects: (folder === undefined ? s.projects : inFolder(s.projects, id, folder)).map((p) =>
          p.id === id
            ? { ...p, name: name ?? p.name, color: patch.color === undefined ? p.color : patch.color, collapsed: patch.collapsed ?? p.collapsed, setup: setup ?? p.setup }
            : p
        )
      }))
      this.publish()
      return this.list().find((p) => p.id === id)!
    },
    reorder: async (ids) => {
      const rank = (id: string) => (ids.includes(id) ? ids.indexOf(id) : ids.length)
      this.edit((s) => ({ projects: grouped(s.projects.toSorted((a, b) => rank(a.id) - rank(b.id))) }))
      this.publish()
    }
  }

  readonly worktreesApi: Omit<HiveApi['worktrees'], 'openIn'> = {
    create: async ({ projectId, name, branch, baseRef }) => {
      const project = this.list().find((p) => p.id === this.record(projectId).id)!
      if (!project.isGitRepo) throw new HiveError('invalid', 'Only a Git project can have worktrees.')
      if (!/^[\p{L}\p{N}_][\p{L}\p{N}._-]{0,99}$/u.test(name)) {
        throw new HiveError('invalid', 'Use letters, numbers, dots, dashes and underscores in the name.')
      }
      const env = await this.deps.env
      const cwd = project.path
      await git(env, cwd, ['check-ref-format', '--branch', branch]).catch(() => {
        throw new HiveError('invalid', `"${branch}" is not a valid branch name.`)
      })
      if (baseRef?.startsWith('-')) throw new HiveError('invalid', 'The base reference is not valid.')

      const root = this.deps.settings().git.worktreeDir.replace(/^~(?=[\\/]|$)/, env['HOME'] ?? homedir())
      const parent = root && isAbsolute(root) ? join(root, basename(cwd)) : join(dirname(cwd), '.hive-worktrees', basename(cwd))
      const path = resolve(parent, name)
      if (await access(path).then(() => true, () => false)) throw new HiveError('conflict', `${path} already exists.`)
      await mkdir(parent, { recursive: true })

      const exists = await git(env, cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false)
      const args = exists ? [path, branch] : ['-b', branch, path, ...(baseRef ? [baseRef] : [])]
      try {
        // Checking out a large repository can take a while. On Windows most of it is waiting for each file,
        // which one process for each core shortens.
        await git(env, cwd, [...(process.platform === 'win32' ? ['-c', 'checkout.workers=0'] : []), 'worktree', 'add', ...args], { timeout: 10 * 60_000, hooks: true })
      } catch (error) {
        if (error instanceof GitError && /already (checked out|used by)/.test(error.stderr)) {
          throw new HiveError('conflict', `${branch} is already checked out in another worktree.`)
        }
        throw error
      }
      const id = worktreeId(await realpath(path))
      await this.read(this.record(projectId))
      // The worktree is there and can be used, so nothing here makes it fail.
      if (project.setup) await this.prepare(id, project, path).catch((error: unknown) => console.error('[hive] could not prepare a worktree', error))
      this.publish()
      return this.worktree(id)
    },
    rename: async (id, name) => {
      this.worktree(id)
      const { [id]: _removed, ...rest } = this.deps.store.value.worktreeNames
      this.edit(() => ({ worktreeNames: name.trim() ? { ...rest, [id]: name.trim() } : rest }))
      this.publish()
    },
    remove: async (id, { force }) => {
      const target = this.worktree(id)
      if (target.isPrimary) throw new HiveError('invalid', 'The main checkout cannot be removed.')
      const env = await this.deps.env
      if (!force) {
        const { files } = await readChanges(env, target.path)
        if (files) throw new HiveError('dirty', `${target.name} has ${files} uncommitted ${files === 1 ? 'file' : 'files'}.`)
      }
      await this.deps.closeTerminals([id])
      const record = this.record(target.projectId)
      await git(env, record.path, ['worktree', 'remove', ...(force ? ['--force'] : []), target.path], { timeout: 5 * 60_000 })
      this.edit((s) => {
        const { [id]: _layout, ...layouts } = s.layouts
        const { [id]: _name, ...worktreeNames } = s.worktreeNames
        return { layouts, worktreeNames }
      })
      await this.read(record)
      this.publish()
    },
    getLayout: async (id) => this.deps.store.value.layouts[id] ?? { tabs: [], activeTabId: null },
    saveLayout: async (id, layout) => {
      this.worktree(id)
      const checked = checkLayout(layout)
      this.edit((s) => ({ layouts: { ...s.layouts, [id]: checked } }))
    }
  }
}
