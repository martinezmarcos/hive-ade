import { execFile } from 'node:child_process'
import { HiveError } from '@shared/contract'
import type { Env } from './shell-env'

export class GitError extends HiveError {
  constructor(readonly stderr: string) {
    super('git', stderr.trim().replace(/^(fatal|error): /, '') || 'Git failed.')
  }
}

export type GitOptions = {
  timeout?: number
  /** Sent to stdin. */
  input?: string
  /** For the few commands that refuse literal paths. */
  magic?: boolean
  /** Keeps the user's locale, because the command runs their hooks. */
  hooks?: boolean
}

/** Runs git without a shell, a pager, prompts, or optional locks that would disturb an agent's own git. */
export function git(env: Env, cwd: string, args: string[], options: GitOptions = {}): Promise<string> {
  const { timeout = 30_000, input } = options
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      args,
      {
        cwd, timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
        // File names are data here, so `*` and `:(top)` in one must not act as a pattern.
        env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: options.magic ? '0' : '1', GIT_PAGER: 'cat', ...(options.hooks ? {} : { LC_ALL: 'C' }) }
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return reject(new HiveError('not-found', 'Git or the folder was not found.'))
        }
        reject(new GitError(error.killed ? 'Git took too long.' : stderr || error.message))
      }
    )
    // Git may leave without reading its input, which is not an error of ours.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

export type WorktreeEntry = { path: string; branch: string | null }

/** Output of `git worktree list --porcelain -z`. The first entry is the main checkout. */
export function parseWorktrees(output: string): WorktreeEntry[] {
  return output.split('\0\0').flatMap((block) => {
    const lines = block.split('\0').filter(Boolean)
    const path = lines.find((line) => line.startsWith('worktree '))?.slice(9)
    // Bare repositories have no files, and prunable entries point at a folder that is gone.
    if (!path || lines.some((line) => line === 'bare' || line.startsWith('prunable'))) return []
    const ref = lines.find((line) => line.startsWith('branch '))?.slice(7)
    return [{ path, branch: ref?.replace(/^refs\/heads\//, '') ?? null }]
  })
}

/** Number of changed files in `git status --porcelain=v2 -z`. A rename takes two fields. */
export function countStatus(output: string): number {
  const fields = output.split('\0').filter(Boolean)
  let files = 0
  for (let i = 0; i < fields.length; i++) {
    if (fields[i]!.startsWith('# ')) continue
    files += 1
    if (fields[i]!.startsWith('2 ')) i += 1
  }
  return files
}

/** Sums `git diff --numstat`. Binary files show "-". */
export function sumNumstat(output: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const match of output.matchAll(/^(\d+)\t(\d+)\t/gm)) {
    additions += Number(match[1])
    deletions += Number(match[2])
  }
  return { additions, deletions }
}

export async function readChanges(env: Env, cwd: string) {
  const [status, diff] = await Promise.all([
    // With the commit and the branch in it. This runs on a timer, and Windows takes long to start each process.
    git(env, cwd, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
    // Fails in a repository without commits, where there is nothing to compare with.
    git(env, cwd, ['diff', '--numstat', '--no-ext-diff', 'HEAD']).catch(() => '')
  ])
  // Changes when anything the Git panel shows does: files, their size in lines, or the commit.
  const name = /(?:^|\0)# branch\.head ([^\0]*)/.exec(status)?.[1] ?? null
  return { files: countStatus(status), ...sumNumstat(diff), branch: name === '(detached)' ? null : name, signature: `${status}\n${diff}` }
}
