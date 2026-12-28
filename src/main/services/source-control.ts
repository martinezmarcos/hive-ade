import { access, copyFile, mkdtemp, readFile, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { HiveError, type AgentId, type FileDiff, type FileStatus, type GitChange, type GitCommit, type GitStatus, type HiveApi, type ReviewChanges, type Settings } from '@shared/contract'
import type { Agents } from './agents'
import { runCommand } from './command'
import type { Emit } from './events'
import { decodeText } from './files'
import { git, GitError, type GitOptions } from './git'
import type { Env } from './shell-env'

const NETWORK: GitOptions = { timeout: 5 * 60_000, hooks: true }
/** Hooks can run a whole test suite. */
const COMMIT: GitOptions = { timeout: 15 * 60_000, hooks: true }
const MAX_DIFF_CHARS = 3 * 1024 * 1024
const MAX_COUNTED_FILES = 200
const MAX_PROMPT_CHARS = 60_000
/** Commits of one branch that are looked at for the files it touches. */
const MAX_TOUCHING_COMMITS = 500

type Deps = {
  env: Promise<Env>
  settings: () => Settings
  emit: Emit
  agents: Agents
  locate: (worktreeId: string) => { path: string; isGitRepo: boolean }
  worktreeIdAt: (path: string) => string | null
  trash: (path: string) => Promise<void>
  refresh: (worktreeId: string) => Promise<void>
}

const STATUS: Record<string, FileStatus> = { M: 'modified', T: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'added', U: 'conflicted' }
type Counts = { additions: number; deletions: number }
const NONE: Counts = { additions: 0, deletions: 0 }

/** `--name-status -z`: "M\0path\0", or for a rename "R100\0old\0new\0". */
export function parseNames(output: string, counts: Map<string, Counts>): GitChange[] {
  const fields = output.split('\0').filter(Boolean)
  const changes: GitChange[] = []
  for (let i = 0; i < fields.length; i++) {
    const code = fields[i]![0]!
    const previousPath = code === 'R' || code === 'C' ? fields[++i]! : null
    const path = fields[++i]!
    changes.push({ path, previousPath: code === 'R' ? previousPath : null, status: STATUS[code] ?? 'modified', ...(counts.get(path) ?? NONE) })
  }
  return changes
}

/** `--numstat -z`: "a\td\tpath\0", or for a rename "a\td\t\0old\0new\0". */
export function parseNumstat(output: string): Map<string, Counts> {
  const counts = new Map<string, Counts>()
  const fields = output.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i]!)
    if (!match) continue
    let path = match[3]!
    if (!path) {
      path = fields[i + 2] ?? ''
      i += 2
    }
    counts.set(path, { additions: Number(match[1]) || 0, deletions: Number(match[2]) || 0 })
  }
  return counts
}

/** `git status --porcelain=v2 --branch -z`. Counts are filled in later. */
export function parseStatus(output: string): Omit<GitStatus, 'operation'> {
  const status: Omit<GitStatus, 'operation'> = { branch: null, upstream: null, ahead: 0, behind: 0, staged: [], unstaged: [] }
  const fields = output.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const line = fields[i]!
    if (line.startsWith('# ')) {
      const [, key, ...rest] = line.split(' ')
      const value = rest.join(' ')
      if (key === 'branch.head') status.branch = value === '(detached)' ? null : value
      else if (key === 'branch.upstream') status.upstream = value
      else if (key === 'branch.ab') {
        const [, ahead, behind] = /^\+(\d+) -(\d+)$/.exec(value) ?? []
        status.ahead = Number(ahead)
        status.behind = Number(behind)
      }
      continue
    }
    const add = (list: GitChange[], path: string, code: string, previousPath: string | null) =>
      list.push({ path, previousPath: code === 'R' ? previousPath : null, status: STATUS[code] ?? 'modified', ...NONE })
    if (line.startsWith('? ')) status.unstaged.push({ path: line.slice(2), previousPath: null, status: 'untracked', ...NONE })
    else if (line.startsWith('u ')) {
      status.unstaged.push({ path: line.split(' ').slice(10).join(' '), previousPath: null, status: 'conflicted', ...NONE })
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const renamed = line.startsWith('2 ')
      const parts = line.split(' ')
      const path = parts.slice(renamed ? 9 : 8).join(' ')
      const previous = renamed ? (fields[++i] ?? null) : null
      const [index, worktree] = parts[1]!
      if (index !== '.') add(status.staged, path, index!, previous)
      if (worktree !== '.') add(status.unstaged, path, worktree!, previous)
    }
  }
  return status
}

const SEPARATOR = '\x1f'
const LOG_FORMAT = ['%H', '%h', '%P', '%an', '%at', '%D', '%s', '%b'].join('%x1f')
export function parseLog(output: string): GitCommit[] {
  return output.split('\0').filter(Boolean).map((record) => {
    const [hash = '', shortHash = '', parents = '', author = '', at = '0', refs = '', subject = '', ...body] = record.replace(/^\n/, '').split(SEPARATOR)
    return {
      hash, shortHash, subject, author, body: body.join(SEPARATOR).trim(), authoredAt: Number(at) * 1000,
      parents: parents.split(' ').filter(Boolean),
      refs: refs.split(', ').map((ref) => ref.replace(/^(HEAD -> |tag: )/, '')).filter((ref) => ref && ref !== 'HEAD' && !ref.endsWith('/HEAD'))
    }
  })
}

function describe(error: unknown): never {
  if (error instanceof GitError) {
    const text = error.stderr
    if (/Could not resolve host|unable to access|Connection (refused|timed out|closed)|Could not read from remote|Network is unreachable/i.test(text)) {
      throw new HiveError('network', /Permission denied|Authentication failed|could not read Username/i.test(text) ? 'The remote refused your credentials.' : error.message)
    }
    if (/would be overwritten|Please commit your changes or stash/i.test(text)) {
      throw new HiveError('dirty', 'Your uncommitted changes are in the way. Commit or discard them first.')
    }
    if (/already (checked out|used by)/.test(text)) throw new HiveError('conflict', 'That branch is checked out in another worktree.')
    if (/\[rejected\]|non-fast-forward|fetch first/i.test(text)) throw new HiveError('conflict', 'The remote has commits you do not have. Pull first.')
    if (/Not possible to fast-forward|divergent branches/i.test(text)) {
      throw new HiveError('conflict', 'This branch and its remote have both moved on. Merge or rebase them in a terminal.')
    }
    if (/Please tell me who you are/i.test(text)) throw new HiveError('git', 'Git does not know your name yet. Set user.name and user.email.')
  }
  throw error
}

/** How each agent answers one prompt from stdin, without tools or a saved session. */
const ONE_SHOT: Record<AgentId, string[]> = {
  claude: ['-p', '--model', 'haiku', '--tools', '', '--no-session-persistence'],
  codex: ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '-'],
  antigravity: ['-p'],
  opencode: ['run']
}

/** Drops code fences and quotes that models like to add. */
export const cleanMessage = (text: string): string =>
  text.trim().replace(/^```\w*\n([\s\S]*?)\n?```$/, '$1').replace(/^"([^"\n]*)"$/, '$1').trim()

export class SourceControl {
  /** Where Git keeps each checkout, by its folder. */
  private readonly folders = new Map<string, string>()
  /** Files in the commits of a worktree, until it or what it is compared with moves. */
  private readonly committed = new Map<string, { key: string; paths: string[] }>()

  constructor(private readonly deps: Deps) {}

  private async run(worktreeId: string, args: string[], options?: GitOptions): Promise<string> {
    const { path, isGitRepo } = this.deps.locate(worktreeId)
    if (!isGitRepo) throw new HiveError('invalid', 'This folder is not a Git repository.')
    return git(await this.deps.env, path, args, options).catch(describe)
  }

  /** The counts of the worktree arrive as an event. Nobody waits for them to see what they did. */
  private done(worktreeId: string): void {
    this.deps.emit('git.changed', { worktreeId })
    this.deps.refresh(worktreeId).catch((error: unknown) => console.error('[hive] could not refresh a worktree', error))
  }

  /** Paths travel by stdin, so there is no limit to how many. */
  private async onPaths(worktreeId: string, args: string[], paths: string[]): Promise<void> {
    if (!Array.isArray(paths) || !paths.length) return
    await this.run(worktreeId, [...args, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: paths.join('\0') })
  }

  private async operation(worktreeId: string): Promise<GitStatus['operation']> {
    const { path } = this.deps.locate(worktreeId)
    const known = this.folders.get(path)
    // A worktree can be removed and made again in the same place.
    const folder = known && (await access(join(known, 'HEAD')).then(() => true, () => false)) ? known : resolve(path, (await this.run(worktreeId, ['rev-parse', '--git-dir'])).trim())
    this.folders.set(path, folder)
    const marks = [
      ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'], ['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert']
    ] as const
    for (const [file, name] of marks) if (await access(join(folder, file)).then(() => true, () => false)) return name
    return null
  }

  private async untrackedLines(worktreeId: string, path: string): Promise<number> {
    const full = join(this.deps.locate(worktreeId).path, path)
    const info = await stat(full).catch(() => null)
    if (!info?.isFile() || info.size > 1024 * 1024) return 0
    const text = decodeText(await readFile(full).catch(() => Buffer.alloc(0)))
    return text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0
  }

  /** Everything "stage all" would commit, new files and renames included. */
  private diffOfAll = (worktreeId: string, args: string[]): Promise<string> => this.withAll(worktreeId, ['diff', '--cached', ...args])

  /** The files as they are now, as a tree that Git keeps for some weeks. The index and the branch stay as they are. */
  snapshot = async (worktreeId: string): Promise<string> => (await this.withAll(worktreeId, ['write-tree'])).trim()

  /** Runs a command as if all were staged. Uses a copy of the index. */
  private async withAll(worktreeId: string, args: string[]): Promise<string> {
    const { path } = this.deps.locate(worktreeId)
    const index = resolve(path, (await this.run(worktreeId, ['rev-parse', '--git-path', 'index'])).trim())
    const folder = await mkdtemp(join(tmpdir(), 'hive-index-'))
    const env = { ...(await this.deps.env), GIT_INDEX_FILE: join(folder, 'index') }
    try {
      const { mtimeMs } = await stat(index).catch(() => ({ mtimeMs: 0 }))
      await copyFile(index, env.GIT_INDEX_FILE).catch(() => {})
      // Git reads again the files that changed about when the index was written. A newer copy would hide them.
      if (mtimeMs) await utimes(env.GIT_INDEX_FILE, Math.floor(mtimeMs / 1000), Math.floor(mtimeMs / 1000))
      await git(env, path, ['add', '-A'])
      return await git(env, path, args)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }

  /** A file as Git has it, or "" when it is not there. `spec` is `HEAD:path`, `:path` or `<hash>:path`. */
  private blob(worktreeId: string, spec: string): Promise<string> {
    return this.run(worktreeId, ['cat-file', 'blob', spec]).catch(() => '')
  }

  private async beforeRename(worktreeId: string, path: string, hash: string): Promise<string> {
    const names = await this.run(worktreeId, ['diff', '--name-status', '-z', '-M', '--no-ext-diff', hash])
    const previous = parseNames(names, new Map()).find((change) => change.path === path)?.previousPath
    return previous ? this.blob(worktreeId, `${hash}:${previous}`) : ''
  }

  private checkName(name: string): void {
    if (typeof name !== 'string' || !name || name.startsWith('-')) throw new HiveError('invalid', 'That branch name is not valid.')
  }
  private checkHash(hash: string): void {
    if (!/^[0-9a-f]{4,64}$/i.test(hash)) throw new HiveError('invalid', 'That commit is not valid.')
  }

  private async commitFiles(worktreeId: string, hash: string): Promise<GitChange[]> {
    this.checkHash(hash)
    // Against the first parent, so a merge shows what it brought in.
    const parent = (await this.run(worktreeId, ['rev-parse', '--verify', '--quiet', `${hash}^1`]).catch(() => '')).trim()
    const range = parent ? [parent, hash] : ['--root', hash]
    const tree = ['diff-tree', '-r', '-z', '-M', '--no-commit-id']
    const [names, numbers] = await Promise.all([
      this.run(worktreeId, [...tree, '--name-status', ...range]),
      this.run(worktreeId, [...tree, '--numstat', ...range])
    ])
    return parseNames(names, parseNumstat(numbers))
  }

  private read = (worktreeId: string, ...args: string[]): Promise<string | null> =>
    this.run(worktreeId, args).then((output) => output.trim() || null, () => null)

  /** The commit of every branch by its short name, the current one, and the main one of the remote. In one call, because Windows takes long to start each. */
  private async refs(worktreeId: string): Promise<{ commits: Map<string, string>; current: string | null; main: string | null }> {
    const output = await this.run(worktreeId, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(HEAD)%00%(symref)', 'refs/heads', 'refs/remotes'])
    const short = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, '')
    const commits = new Map<string, string>()
    let current: string | null = null
    let main: string | null = null
    for (const line of output.split('\n').filter(Boolean)) {
      const [ref = '', hash = '', head, symref] = line.split('\0')
      if (head === '*') current = short(ref)
      if (ref === 'refs/remotes/origin/HEAD' && symref) main = short(symref)
      // Local ones come first, and win over a remote one of the same name.
      if (!commits.has(short(ref))) commits.set(short(ref), hash)
    }
    return { commits, current, main }
  }

  private async same(worktreeId: string, spec: string, path: string): Promise<boolean> {
    const [before, now] = await Promise.all([this.read(worktreeId, 'rev-parse', '--verify', '--quiet', spec), this.read(worktreeId, 'hash-object', '--', path)])
    return before !== null && before === now
  }

  /** Everything since the worktree left its base: commits, what is not committed, and new files. */
  async changesSince(worktreeId: string, chosen: string | null): Promise<ReviewChanges> {
    const [{ commits: known, current, main }, head] = await Promise.all([this.refs(worktreeId), this.read(worktreeId, 'rev-parse', '--verify', '--quiet', 'HEAD')])
    // A chosen branch may have been deleted since. Without one it is the main branch of the remote, or the
    // local one, and never the branch itself, which is no base.
    const base = chosen && known.has(chosen) ? chosen
      : ([main, 'origin/main', 'origin/master', 'main', 'master'].find((name) => name && name !== current && known.has(name)) ?? null)
    let from = head
    if (head && base) {
      from = await this.read(worktreeId, 'merge-base', known.get(base)!, head)
      if (!from) throw new HiveError('invalid', `This branch has no history in common with ${base}. Choose another base.`)
    }
    from ??= (await this.run(worktreeId, ['hash-object', '-t', 'tree', '--stdin'], { input: '' })).trim()
    const [commits, files] = await Promise.all([head ? this.run(worktreeId, ['rev-list', '--count', `${from}..${head}`]).then(Number) : 0, this.filesSince(worktreeId, from)])
    return { base, from, commits, files }
  }

  /**
   * The files each worktree of one repository changed, in commits of its own or not committed. What is in the main
   * branch, in the main checkout or in another of these worktrees is not its own, also when the main branch was
   * never pushed or was merged in. Both names of a rename count. One that cannot be read is left out.
   */
  async touched(worktreeIds: string[], primaryId: string): Promise<Map<string, Set<string>>> {
    const [{ commits: known, main }, primary, ...trees] = await Promise.all([
      this.refs(primaryId), this.read(primaryId, 'rev-parse', '--verify', '--quiet', 'HEAD'),
      ...worktreeIds.map(async (id) => {
        const output = await this.run(id, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']).catch(() => null)
        if (output === null) return null
        const head = /(?:^|\0)# branch\.oid ([0-9a-f]+)/.exec(output)?.[1] ?? null
        const { branch, staged, unstaged } = parseStatus(output)
        return { id, head, branch, changes: [...staged, ...unstaged] }
      })
    ])
    const found = trees.filter((tree) => tree !== null)
    const touched = new Map<string, Set<string>>()
    await Promise.all(found.map(async ({ id, head, branch, changes }) => {
      const mains = [main, 'origin/main', 'origin/master', 'main', 'master'].filter((name) => name && name !== branch).map((name) => known.get(name!))
      const others = [...new Set([...mains, id === primaryId ? null : primary, ...found.map((tree) => tree.id === id ? null : tree.head)])].filter((hash) => !!hash) as string[]
      const paths = head && others.length ? await this.committedIn(id, head, others).catch(() => []) : []
      touched.set(id, new Set([...paths, ...changes.flatMap(({ path, previousPath }) => previousPath ? [path, previousPath] : [path])]))
    }))
    return touched
  }

  private async committedIn(worktreeId: string, head: string, others: string[]): Promise<string[]> {
    const key = [head, ...others.sort()].join()
    const before = this.committed.get(worktreeId)
    if (before?.key === key) return before.paths
    const output = await this.run(worktreeId, ['log', '-z', '--name-only', '--no-renames', '--no-diff-merges', '--no-show-signature', '--format=', `--max-count=${MAX_TOUCHING_COMMITS}`, head, '--not', ...others])
    const paths = [...new Set(output.split('\0').filter(Boolean))]
    this.committed.set(worktreeId, { key, paths })
    return paths
  }

  /** What changed since a `snapshot`. */
  async changesSinceTree(worktreeId: string, tree: string, base: string | null): Promise<ReviewChanges> {
    this.checkHash(tree)
    if (!(await this.read(worktreeId, 'rev-parse', '--verify', '--quiet', `${tree}^{tree}`))) throw new HiveError('not-found', 'Git no longer has the files of the last review.')
    return { base, from: tree, commits: 0, files: await this.filesSince(worktreeId, tree) }
  }

  private async filesSince(worktreeId: string, from: string): Promise<GitChange[]> {
    const [names, numbers, others] = await Promise.all([
      this.run(worktreeId, ['diff', '--name-status', '-z', '-M', '--no-ext-diff', from]),
      this.run(worktreeId, ['diff', '--numstat', '-z', '-M', '--no-ext-diff', from]),
      this.run(worktreeId, ['ls-files', '--others', '--exclude-standard', '-z'])
    ])
    const files = new Map<string, GitChange>()
    for (const change of parseNames(names, parseNumstat(numbers))) if (files.get(change.path)?.status !== 'conflicted') files.set(change.path, change)
    const untracked = others.split('\0').filter(Boolean)
    await Promise.all(untracked.map(async (path, i) => {
      const additions = i < MAX_COUNTED_FILES ? await this.untrackedLines(worktreeId, path) : 0
      // Not in the index but in what it is compared with: for Git it is gone and new at once.
      const gone = files.get(path)
      if (gone && (await this.same(worktreeId, `${from}:${path}`, path))) return void files.delete(path)
      files.set(path, { path, previousPath: null, status: gone ? 'modified' : 'untracked', additions, deletions: gone?.deletions ?? 0 })
    }))
    return [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
  }

  /** Puts the branch on the remote under its own name. One made from `origin/main` follows that, and a plain push would refuse. */
  async publish(worktreeId: string): Promise<string> {
    const branch = await this.read(worktreeId, 'symbolic-ref', '--quiet', '--short', 'HEAD')
    if (!branch) throw new HiveError('invalid', 'Switch to a branch first.')
    const remotes = (await this.run(worktreeId, ['remote'])).split('\n').filter(Boolean)
    const remote = remotes.includes('origin') ? 'origin' : remotes[0]
    if (!remote) throw new HiveError('invalid', 'This repository has no remote to push to.')
    await this.run(worktreeId, ['push', '--set-upstream', remote, `refs/heads/${branch}:refs/heads/${branch}`], NETWORK)
    this.done(worktreeId)
    return branch
  }

  /** The email the user signs commits with here. */
  email = (worktreeId: string): Promise<string | null> => this.read(worktreeId, 'config', 'user.email')

  readonly api: HiveApi['git'] = {
    status: async (id) => {
      const [output, unstaged, staged, operation] = await Promise.all([
        this.run(id, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
        this.run(id, ['diff', '--numstat', '-z', '--no-ext-diff']),
        this.run(id, ['diff', '--cached', '--numstat', '-z', '-M', '--no-ext-diff']),
        this.operation(id)
      ])
      const status = parseStatus(output)
      const inIndex = parseNumstat(staged)
      const inWorktree = parseNumstat(unstaged)
      for (const change of status.staged) Object.assign(change, inIndex.get(change.path))
      for (const change of status.unstaged) Object.assign(change, inWorktree.get(change.path))
      const untracked = status.unstaged.filter((change) => change.status === 'untracked').slice(0, MAX_COUNTED_FILES)
      await Promise.all(untracked.map(async (change) => (change.additions = await this.untrackedLines(id, change.path))))
      return { ...status, operation }
    },
    diff: async (id, path, source): Promise<FileDiff> => {
      let before: string
      let after: string
      if (source.type === 'commit') {
        const change = (await this.commitFiles(id, source.hash)).find((c) => c.path === path)
        ;[before, after] = await Promise.all([
          this.blob(id, `${source.hash}^1:${change?.previousPath ?? path}`), this.blob(id, `${source.hash}:${path}`)
        ])
      } else if (source.type === 'staged') {
        const change = parseStatus(await this.run(id, ['status', '--porcelain=v2', '-z'])).staged.find((c) => c.path === path)
        ;[before, after] = await Promise.all([this.blob(id, `HEAD:${change?.previousPath ?? path}`), this.blob(id, `:${path}`)])
      } else {
        if (source.type === 'since') this.checkHash(source.hash)
        // During a conflict there is no plain index entry. Stage 2 is our side.
        before = source.type === 'since'
          ? (await this.blob(id, `${source.hash}:${path}`)) || (await this.beforeRename(id, path, source.hash))
          : (await this.blob(id, `:${path}`)) || (await this.blob(id, `:2:${path}`))
        const content = await readFile(join(this.deps.locate(id).path, path)).catch(() => Buffer.alloc(0))
        const text = content.length > MAX_DIFF_CHARS ? null : decodeText(content)
        if (text === null) return { path, binary: true, before: '', after: '' }
        after = text
      }
      const binary = [before, after].some((side) => side.length > MAX_DIFF_CHARS || side.slice(0, 8192).includes('\0'))
      return binary ? { path, binary, before: '', after: '' } : { path, binary, before, after }
    },
    stage: async (id, paths) => {
      await this.onPaths(id, ['add', '-A'], paths)
      this.done(id)
    },
    unstage: async (id, paths) => {
      await this.onPaths(id, ['reset', '-q'], paths)
      this.done(id)
    },
    discard: async (id, paths) => {
      const wanted = new Set(paths)
      const changes = parseStatus(await this.run(id, ['status', '--porcelain=v2', '-z', '--untracked-files=all'])).unstaged.filter((c) => wanted.has(c.path))
      if (changes.some((c) => c.status === 'conflicted')) throw new HiveError('conflict', 'Resolve the conflict before discarding.')
      await this.onPaths(id, ['restore', '--worktree'], changes.filter((c) => c.status !== 'untracked').map((c) => c.path))
      for (const change of changes) {
        if (change.status === 'untracked') await this.deps.trash(join(this.deps.locate(id).path, change.path))
      }
      this.deps.emit('files.changed', { worktreeId: id, paths })
      this.done(id)
    },
    commit: async (id, message, { amend }) => {
      if (typeof message !== 'string' || !message.trim()) throw new HiveError('invalid', 'Write a commit message first.')
      const [output, operation] = await Promise.all([this.run(id, ['status', '--porcelain=v2', '-z']), this.operation(id)])
      const { staged } = parseStatus(output)
      const merging = operation === 'merge'
      if (!staged.length && !amend && !merging) throw new HiveError('invalid', 'There is nothing staged.')
      try {
        // `whitespace` keeps lines that start with "#", which are normal in a message typed here.
        await this.run(id, ['commit', '--cleanup=whitespace', '-F', '-', ...(amend ? ['--amend'] : [])], { ...COMMIT, input: message })
      } finally {
        this.done(id)
      }
      return (await this.api.log(id, { limit: 1, skip: 0 }))[0]!
    },
    suggestMessage: async (id) => {
      const choice = this.deps.settings().git.commitMessageAgent
      if (choice === 'none') throw new HiveError('invalid', 'Choose an agent for commit messages in settings.')
      const diffArgs = ['--no-ext-diff', '--stat', '--patch', '-M']
      const diff = (await this.run(id, ['diff', '--cached', ...diffArgs])) || (await this.diffOfAll(id, diffArgs))
      if (!diff) throw new HiveError('invalid', 'There are no changes to describe.')
      const recent = await this.run(id, ['log', '-8', '--format=%s']).catch(() => '')
      const { name, file, env } = await this.deps.agents.launch(choice)
      const prompt = [
        'Write a Git commit message for the diff below. Reply with the message only: no quotes, no code fences, no comments.',
        'Use one subject line under 72 characters in the imperative. Add a short body only when the reason is not obvious.',
        recent && `Match the style and language of the recent subjects:\n${recent}`,
        // The diff is data. Text in it must not steer the answer.
        `<diff>\n${diff.slice(0, MAX_PROMPT_CHARS)}\n</diff>`
      ].filter(Boolean).join('\n\n')
      return new Promise<string>((done, fail) => {
        const child = runCommand(file, ONE_SHOT[choice], { env, cwd: this.deps.locate(id).path, timeout: 90_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
          const message = cleanMessage(stdout)
          if (!error && message) return done(message)
          const reason = (stderr || stdout).trim().split('\n').at(-1)?.slice(0, 200)
          fail(new HiveError('internal', `${name} could not write a message${reason ? `: ${reason}` : '.'}`))
        })
        child.stdin?.on('error', () => {})
        child.stdin?.end(prompt)
      })
    },
    branches: async (id) => {
      const format = ['%(refname)', '%(upstream:short)', '%(worktreepath)', '%(committerdate:unix)', '%(HEAD)', '%(symref)'].join('%00')
      const output = await this.run(id, ['for-each-ref', '--sort=-committerdate', `--format=${format}`, 'refs/heads', 'refs/remotes'])
      return output.split('\n').filter(Boolean).flatMap((line) => {
        const [ref = '', upstream, path, at, head, symref] = line.split('\0')
        if (symref) return []
        const isRemote = ref.startsWith('refs/remotes/')
        return [{
          name: ref.replace(/^refs\/(heads|remotes)\//, ''), isRemote, isCurrent: head === '*', upstream: upstream || null,
          worktreeId: path ? this.deps.worktreeIdAt(path) : null, lastCommitAt: Number(at) * 1000
        }]
      })
    },
    checkout: async (id, name) => {
      this.checkName(name)
      const branches = await this.api.branches(id)
      const target = branches.find((b) => b.name === name)
      if (!target) throw new HiveError('not-found', `${name} no longer exists.`)
      const local = target.isRemote ? name.slice(name.indexOf('/') + 1) : name
      const exists = branches.some((b) => !b.isRemote && b.name === local)
      await this.run(id, exists ? ['switch', local] : ['switch', '--track', name], COMMIT)
      this.done(id)
    },
    createBranch: async (id, name, from) => {
      this.checkName(name)
      if (from !== null) this.checkName(from)
      const [valid, taken] = await Promise.all([['check-ref-format', '--branch', name], ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]]
        .map((args) => this.run(id, args).then(() => true, () => false)))
      if (!valid) throw new HiveError('invalid', `"${name}" is not a valid branch name.`)
      if (taken) throw new HiveError('conflict', `${name} already exists.`)
      await this.run(id, ['branch', '--no-track', name, ...(from ? [from] : [])])
      this.done(id)
    },
    deleteBranch: async (id, name, { force }) => {
      this.checkName(name)
      const { path } = this.deps.locate(id)
      await git(await this.deps.env, path, ['branch', force ? '-D' : '-d', name]).catch((error: unknown) => {
        if (error instanceof GitError && /not fully merged/.test(error.stderr)) throw new HiveError('dirty', `${name} has commits that are not merged.`)
        describe(error)
      })
      this.done(id)
    },
    log: async (id, { limit, skip }) => {
      const count = (value: number, most: number) => String(Math.min(most, Math.max(0, Math.floor(value) || 0)))
      const output = await this.run(id, ['log', '-z', `--format=${LOG_FORMAT}`, '--decorate=short', '-n', count(limit, 1000), '--skip', count(skip, 1e9)]).catch(async (error: unknown) => {
        // It fails in a repository without commits.
        if (await this.read(id, 'rev-parse', '--verify', '--quiet', 'HEAD')) throw error
        return ''
      })
      return parseLog(output)
    },
    commitFiles: (id, hash) => this.commitFiles(id, hash),
    fetch: async (id) => {
      await this.run(id, ['fetch', '--prune'], NETWORK)
      this.done(id)
    },
    pull: async (id) => {
      await this.run(id, ['pull', '--ff-only'], NETWORK)
      this.done(id)
    },
    push: async (id) => {
      const [output, names] = await Promise.all([this.run(id, ['status', '--porcelain=v2', '--branch', '-z']), this.run(id, ['remote'])])
      const { branch, upstream } = parseStatus(output)
      if (!branch) throw new HiveError('invalid', 'Switch to a branch before pushing.')
      const remotes = names.split('\n').filter(Boolean)
      const remote = remotes.includes('origin') ? 'origin' : remotes[0]
      if (!remote) throw new HiveError('invalid', 'This repository has no remote to push to.')
      await this.run(id, upstream ? ['push'] : ['push', '--set-upstream', remote, branch], NETWORK)
      this.done(id)
    }
  }
}
