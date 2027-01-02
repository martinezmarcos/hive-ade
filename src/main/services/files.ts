import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { watch, type Dirent, type FSWatcher } from 'node:fs'
import { access, chmod, constants, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
import { HiveError, type FileEntry, type HiveApi, type SearchMatch } from '@shared/contract'
import type { Emit } from './events'
import { git } from './git'
import type { Env } from './shell-env'

const MAX_TEXT_BYTES = 3 * 1024 * 1024
const MAX_IMAGE_BYTES = 25 * 1024 * 1024
/** What the page can draw. */
const IMAGES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon'
}
const MAX_WATCHED = 300
const MAX_LISTED = 50_000
const LIST_FRESH_MS = 2_000
const PREVIEW_CHARS = 240
/** Skipped when a plain folder has no Git to say what to ignore. */
const HEAVY = new Set(['node_modules', '.git', '.venv', '__pycache__', 'target', 'dist', '.cache'])

/** On Windows: a disk, another separator, a stream of a file, and the other names of `.git`. */
const FOREIGN = /[\\:]|^\.git[. ]*$|^git~\d+$|^\.{2,}[. ]*$/i

type Deps = {
  env: Promise<Env>
  emit: Emit
  locate: (worktreeId: string) => { path: string; isGitRepo: boolean }
  trash: (path: string) => Promise<void>
  /** Opens a folder in the file manager. */
  openFolder: (path: string) => Promise<void>
  /** Opens the folder that holds it, with it selected. */
  showInFolder: (path: string) => void
  /** Something changed on disk. The Git state may have too. */
  touched: (worktreeId: string) => void
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code
const versionOf = (content: Buffer) => createHash('sha1').update(content).digest('hex')

/** Null for binary content, including text in an encoding that would not survive a save. */
export function decodeText(content: Buffer): string | null {
  if (content.subarray(0, 8192).includes(0)) return null
  try {
    // Keep a byte order mark, so saving puts it back.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content)
  } catch {
    return null
  }
}

/** Higher is better, null is no match. Favors the file name, word starts and runs of characters. */
export function fuzzyScore(query: string, path: string): number | null {
  const text = path.toLowerCase()
  const nameAt = path.lastIndexOf('/') + 1
  let score = 0
  let at = -1
  // Start in the file name when all of the query fits there.
  const from = isSubsequence(query, text.slice(nameAt)) ? nameAt : 0
  at = from - 1
  for (const char of query) {
    const next = text.indexOf(char, at + 1)
    if (next < 0) return null
    if (next === at + 1 && at >= from) score += 6
    if (next === nameAt) score += 8
    else if (/[/._\-\s]/.test(text[next - 1] ?? '/') || (path[next] !== text[next] && path[next - 1] === text[next - 1])) score += 5
    if (next >= nameAt) score += 2
    at = next
  }
  return score - path.length / 100
}
function isSubsequence(query: string, text: string): boolean {
  let at = -1
  return [...query].every((char) => (at = text.indexOf(char, at + 1)) >= 0)
}

export class Files {
  private readonly watchers = new Map<string, FSWatcher>()
  private readonly pending = new Map<string, Set<string>>()
  private readonly lists = new Map<string, { at: number; paths: Promise<string[]> }>()

  constructor(private readonly deps: Deps) {}

  /**
   * Turns a worktree path into a real one and refuses to leave the worktree, also through a link.
   * `self` keeps the last part unresolved, to act on a link and not on what it points to.
   */
  private async resolve(worktreeId: string, path: string, self = false): Promise<string> {
    const invalid = new HiveError('invalid', 'That path is not inside the worktree.')
    if (typeof path !== 'string' || path.includes('\0') || isAbsolute(path)) throw invalid
    const parts = path.split('/').filter(Boolean)
    if (parts.some((part) => part === '..' || part === '.' || part === '.git' || (process.platform === 'win32' && FOREIGN.test(part)))) throw invalid
    const root = await realpath(this.deps.locate(worktreeId).path)
    const full = join(root, ...parts)
    const inside = (target: string) => target === root || target.startsWith(root + sep)
    // What does not exist yet is judged by its nearest folder that does.
    let probe = self && parts.length ? dirname(full) : full
    for (;;) {
      const real = await realpath(probe).catch((error: unknown) => {
        if (codeOf(error) === 'ENOENT') return null
        throw error
      })
      if (real) {
        if (!inside(real)) throw invalid
        return join(real, relative(probe, full))
      }
      if (await lstat(probe).then(() => true, () => false)) throw invalid // A dangling link.
      probe = dirname(probe)
    }
  }

  private changed(worktreeId: string, ...paths: string[]): void {
    this.lists.delete(worktreeId)
    this.deps.emit('files.changed', { worktreeId, paths })
    this.deps.touched(worktreeId)
  }

  /** Watches one folder, not its children. Only folders that are on screen get here. */
  private watch(worktreeId: string, folder: string, real: string): void {
    const key = `${worktreeId}\0${folder}`
    const known = this.watchers.get(key)
    if (known) {
      // Move to the end, so the folder used least recently is dropped first.
      this.watchers.delete(key)
      this.watchers.set(key, known)
      return
    }
    try {
      const watcher = watch(real, (_event, name) => {
        if (!name || name === '.git' || name.endsWith('.hive-tmp')) return
        const waiting = this.pending.get(worktreeId) ?? new Set()
        if (!this.pending.has(worktreeId)) {
          this.pending.set(worktreeId, waiting)
          setTimeout(() => {
            this.pending.delete(worktreeId)
            this.changed(worktreeId, ...waiting)
          }, 120)
        }
        waiting.add(folder ? `${folder}/${name}` : name)
      })
      const drop = () => {
        watcher.close()
        if (this.watchers.get(key) === watcher) this.watchers.delete(key)
      }
      watcher.on('error', drop)
      this.watchers.set(key, watcher)
      if (this.watchers.size > MAX_WATCHED) {
        const [oldest, stale] = this.watchers.entries().next().value!
        stale.close()
        this.watchers.delete(oldest)
      }
    } catch {
      // Out of watches. The list still refreshes when the user acts on it.
    }
  }

  /** Windows does not delete a folder that is being watched. */
  release(worktreeIds: string[]): void {
    for (const [key, watcher] of this.watchers) {
      if (!worktreeIds.includes(key.split('\0')[0]!)) continue
      watcher.close()
      this.watchers.delete(key)
    }
  }

  dispose(): void {
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
  }

  private allPaths(worktreeId: string): Promise<string[]> {
    const cached = this.lists.get(worktreeId)
    if (cached && Date.now() - cached.at < LIST_FRESH_MS) return cached.paths
    const { path, isGitRepo } = this.deps.locate(worktreeId)
    const paths = isGitRepo
      ? this.deps.env.then(async (env) => {
          const output = await git(env, path, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--deduplicate'])
          return output.split('\0').filter(Boolean)
        })
      : this.walk(path)
    this.lists.set(worktreeId, { at: Date.now(), paths })
    paths.catch(() => this.lists.delete(worktreeId))
    return paths
  }

  private async walk(root: string): Promise<string[]> {
    const found: string[] = []
    const queue = ['']
    for (let folder = queue.shift(); folder !== undefined && found.length < MAX_LISTED; folder = queue.shift()) {
      for (const entry of await readdir(join(root, folder), { withFileTypes: true }).catch((): Dirent[] => [])) {
        const path = folder ? `${folder}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (!HEAVY.has(entry.name)) queue.push(path)
        } else found.push(path)
      }
    }
    return found
  }

  readonly api: HiveApi['files'] = {
    list: async (worktreeId, path) => {
      const real = await this.resolve(worktreeId, path)
      const entries = await readdir(real, { withFileTypes: true }).catch((error: unknown) => {
        throw new HiveError('not-found', codeOf(error) === 'EACCES' ? 'You cannot read that folder.' : 'That folder no longer exists.')
      })
      this.watch(worktreeId, path, real)
      const visible = entries.filter((entry) => entry.name !== '.git')
      const pathOf = (name: string) => (path ? `${path}/${name}` : name)
      let ignored = new Set<string>()
      const { path: root, isGitRepo } = this.deps.locate(worktreeId)
      if (isGitRepo && visible.length) {
        // Exits with 1 when nothing is ignored.
        const output = await git(await this.deps.env, root, ['check-ignore', '-z', '--stdin'], {
          magic: true,
          // The `./` keeps a name such as `:(x)` from reading as a pattern. Git echoes it back.
          input: visible.map((entry) => `./${pathOf(entry.name)}\0`).join('')
        }).catch(() => '')
        ignored = new Set(output.split('\0').map((name) => name.slice(2)))
      }
      return visible
        .map((entry): FileEntry => ({
          name: entry.name, path: pathOf(entry.name), ignored: ignored.has(pathOf(entry.name)),
          kind: entry.isDirectory() ? 'directory' : entry.isSymbolicLink() ? 'symlink' : 'file'
        }))
        .sort((a, b) =>
          Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        )
    },
    read: async (worktreeId, path) => {
      const real = await this.resolve(worktreeId, path)
      const info = await stat(real).catch(() => null)
      if (!info) throw new HiveError('not-found', `${path} no longer exists.`)
      if (!info.isFile()) throw new HiveError('invalid', `${path} is not a file.`)
      const image = IMAGES[extname(path).toLowerCase()]
      if (info.size > (image ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES)) return { kind: 'too-large', size: info.size }
      const content = await readFile(real)
      // Text in place of an image is what Git LFS leaves, and says more than a broken picture.
      const text = decodeText(content)
      const folder = path.includes('/') ? dirname(path) : ''
      if (text === null && !image) return { kind: 'binary', size: info.size }
      this.watch(worktreeId, folder, dirname(real))
      if (text === null) return { kind: 'image', type: image!, data: new Uint8Array(content), size: info.size, version: versionOf(content) }
      const readOnly = await access(real, constants.W_OK).then(() => false, () => true)
      return { kind: 'text', text, version: versionOf(content), readOnly }
    },
    write: async (worktreeId, path, text, version) => {
      const real = await this.resolve(worktreeId, path)
      const content = Buffer.from(text, 'utf8')
      if (version === null) {
        await mkdir(dirname(real), { recursive: true })
        await writeFile(real, content, { flag: 'wx' }).catch((error: unknown) => {
          throw codeOf(error) === 'EEXIST' ? new HiveError('conflict', `${path} already exists.`) : error
        })
      } else {
        const current = await readFile(real).catch(() => null)
        if (!current || versionOf(current) !== version) throw new HiveError('conflict', `${basename(path)} changed on disk.`)
        // Write beside it and swap, so a crash never leaves half a file.
        const temporary = `${real}.${randomUUID().slice(0, 8)}.hive-tmp`
        try {
          await writeFile(temporary, content, { flag: 'wx' })
          await chmod(temporary, (await stat(real)).mode)
          await rename(temporary, real)
        } catch (error) {
          await rm(temporary, { force: true })
          if (codeOf(error) === 'EACCES' || codeOf(error) === 'EPERM') throw new HiveError('invalid', `You cannot write to ${path}.`)
          throw error
        }
      }
      this.changed(worktreeId, path)
      return { version: versionOf(content) }
    },
    createFolder: async (worktreeId, path) => {
      const real = await this.resolve(worktreeId, path)
      if (await lstat(real).then(() => true, () => false)) throw new HiveError('conflict', `${path} already exists.`)
      await mkdir(real, { recursive: true })
      this.changed(worktreeId, path)
    },
    rename: async (worktreeId, from, to) => {
      const source = await this.resolve(worktreeId, from, true)
      const target = await this.resolve(worktreeId, to, true)
      const root = await this.resolve(worktreeId, '')
      if (source === root || target === root) throw new HiveError('invalid', 'The worktree itself cannot be moved here.')
      if (target.startsWith(source + sep)) throw new HiveError('invalid', 'A folder cannot move into itself.')
      const before = await lstat(source).catch(() => null)
      if (!before) throw new HiveError('not-found', `${from} no longer exists.`)
      // On a disk that ignores case, `Readme` to `README` finds itself.
      const there = await lstat(target).catch(() => null)
      if (there && there.ino !== before.ino) throw new HiveError('conflict', `${to} already exists.`)
      await mkdir(dirname(target), { recursive: true })
      await rename(source, target)
      this.changed(worktreeId, from, to)
    },
    trash: async (worktreeId, path) => {
      const real = await this.resolve(worktreeId, path, true)
      if (real === (await this.resolve(worktreeId, ''))) throw new HiveError('invalid', 'The worktree itself cannot be deleted here.')
      if (!(await lstat(real).catch(() => null))) throw new HiveError('not-found', `${path} no longer exists.`)
      await this.deps.trash(real)
      this.changed(worktreeId, path)
    },
    reveal: async (worktreeId, path) => {
      const real = await this.resolve(worktreeId, path, true)
      if (!(await lstat(real).catch(() => null))) throw new HiveError('not-found', `${path} no longer exists.`)
      // Only the worktree is opened. Opening a file would run it with whatever the system has for it.
      if (real === (await this.resolve(worktreeId, ''))) await this.deps.openFolder(real)
      else this.deps.showInFolder(real)
    },
    find: async (worktreeId, query, limit) => {
      const paths = await this.allPaths(worktreeId)
      const wanted = query.toLowerCase().replaceAll(/\s+/g, '')
      if (!wanted) return paths.slice(0, limit)
      return paths
        .flatMap((path) => {
          const score = fuzzyScore(wanted, path)
          return score === null ? [] : [{ path, score }]
        })
        .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
        .slice(0, limit)
        .map(({ path }) => path)
    },
    search: async (worktreeId, { text, regex, caseSensitive, limit }) => {
      if (!text) return { matches: [], truncated: false }
      let pattern: RegExp
      try {
        pattern = new RegExp(regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi')
      } catch {
        throw new HiveError('invalid', 'The regular expression is not valid.')
      }
      const { path: cwd, isGitRepo } = this.deps.locate(worktreeId)
      const args = [
        'grep', '-n', '-I', '-z', '--no-color', '--full-name', regex ? '-E' : '-F', ...(caseSensitive ? [] : ['-i']),
        ...(isGitRepo ? ['--untracked'] : ['--no-index']), '-e', text
      ]
      return this.grep(args, cwd, pattern, Math.min(Math.max(1, limit), 5_000))
    }
  }

  /** Reads `git grep` as it runs and stops it at the limit, so a common word in a big repo stays quick. */
  private async grep(args: string[], cwd: string, pattern: RegExp, limit: number): Promise<{ matches: SearchMatch[]; truncated: boolean }> {
    const env = await this.deps.env
    return new Promise((resolve, reject) => {
      const child = spawn('git', args, { cwd, env: { ...env, GIT_OPTIONAL_LOCKS: '0' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      const matches: SearchMatch[] = []
      let truncated = false
      let rest = ''
      let problem = ''
      const timer = setTimeout(() => stop(), 20_000)
      const stop = () => {
        truncated = true
        child.kill('SIGKILL')
      }
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        if (truncated) return
        const lines = (rest + chunk).split('\n')
        rest = lines.pop() ?? ''
        for (const raw of lines) {
          const [path, number, ...body] = raw.split('\0')
          if (!path || !number) continue
          const line = body.join('\0').replace(/\r$/, '')
          for (const match of line.matchAll(pattern)) {
            if (!match[0]) continue
            if (matches.length === limit) return stop()
            // A minified file has lines of a megabyte. Keep the part around the match.
            const start = Math.max(0, match.index - 60)
            matches.push({
              path, line: Number(number), column: match.index + 1, length: match[0].length,
              preview: line.slice(start, start + PREVIEW_CHARS), previewStart: start
            })
          }
        }
      })
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (problem += chunk))
      child.on('error', reject)
      child.on('close', (code) => {
        clearTimeout(timer)
        // 1 means no matches.
        if (truncated || code === 0 || code === 1) resolve({ matches, truncated })
        else reject(new HiveError('invalid', problem.trim().replace(/^fatal: /, '') || 'The search failed.'))
      })
    })
  }
}
