import { HiveError, type GitCommit, type HiveApi, type MergeMethod, type Project, type PullCheck, type PullDetail, type PullRequest, type PullsState } from '@shared/contract'
import { runCommand, which } from './command'
import type { Emit } from './events'
import type { Env } from './shell-env'
import type { SourceControl } from './source-control'

/** Opening the view again soon shows what is known instead of asking GitHub once more. */
const FRESH_MS = 45_000
const RECENT_MS = 7 * 86_400_000
const FIELDS = 'number,title,url,headRefName,state,isDraft,reviewDecision,statusCheckRollup,updatedAt'

type Row = Record<string, unknown>
/** Runs `gh` in a folder. Null when the folder has no GitHub repository. */
export type Gh = (folder: string, args: string[], input?: string) => Promise<string | null>

const s = (value: unknown): string => (typeof value === 'string' ? value : '')

const parse = (text: string): Row => {
  try {
    return JSON.parse(text) as Row
  } catch {
    throw new HiveError('network', 'GitHub sent an answer Hive could not read.')
  }
}

const FAILED = ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']
/** A check run has a status and then a conclusion. An older commit status only has a state. */
const resultOf = (check: Row): string => (s(check.status) && s(check.status) !== 'COMPLETED' ? 'PENDING' : s(check.conclusion) || s(check.state))

export function readChecks(value: unknown): PullCheck[] {
  const checks = new Map<string, PullCheck>()
  for (const check of (Array.isArray(value) ? value : []) as Row[]) {
    const result = resultOf(check)
    const url = s(check.detailsUrl) || s(check.targetUrl)
    const name = [s(check.workflowName), s(check.name) || s(check.context)].filter(Boolean).join(' / ')
    checks.set(name, {
      name, url: /^https:\/\//.test(url) ? url : null,
      state: FAILED.includes(result) ? 'failing' : ['PENDING', 'EXPECTED', ''].includes(result) ? 'running' : ['SKIPPED', 'NEUTRAL'].includes(result) ? 'skipped' : 'passing'
    })
  }
  return [...checks.values()]
}

function checksOf(value: unknown): PullRequest['checks'] {
  const checks = (Array.isArray(value) ? value : []) as Row[]
  if (!checks.length) return null
  const results = checks.map(resultOf)
  if (results.some((r) => FAILED.includes(r))) return 'failing'
  return results.some((r) => ['PENDING', 'EXPECTED', ''].includes(r)) ? 'running' : 'passing'
}

export function readPull(projectId: string, row: Row): PullRequest | null {
  if (typeof row.number !== 'number' || !/^https:\/\//.test(s(row.url))) return null
  const review = s(row.reviewDecision)
  return {
    projectId, number: row.number, title: s(row.title), url: s(row.url), branch: s(row.headRefName),
    state: row.state === 'MERGED' ? 'merged' : row.state === 'CLOSED' ? 'closed' : row.isDraft === true ? 'draft' : 'open',
    review: review === 'APPROVED' ? 'approved' : review === 'CHANGES_REQUESTED' ? 'changes-requested' : review === 'REVIEW_REQUIRED' ? 'required' : null,
    checks: checksOf(row.statusCheckRollup), updatedAt: Date.parse(s(row.updatedAt)) || 0
  }
}

class GhError extends HiveError {
  constructor(readonly stderr: string) {
    super('network', 'GitHub did not answer.')
  }
}

/** What GitHub refused, in its own words. */
function refuse(error: unknown): never {
  if (!(error instanceof GhError)) throw error
  const text = error.stderr.trim()
  if (/already exists/i.test(text)) throw new HiveError('conflict', 'This branch has a pull request already.')
  if (/head (branch|commit|sha).*(modified|match|changed)|expected head/i.test(text)) throw new HiveError('conflict', 'It has new commits. Look at them before merging.')
  if (/No commits between/i.test(text)) throw new HiveError('invalid', 'There are no commits to put in it.')
  const reason = text.split('\n')[0]?.replace(/^(X|failed to \w+|pull request create failed|GraphQL):?\s*/gi, '').slice(0, 300)
  throw reason ? new HiveError('invalid', reason) : error
}

const MERGE: Record<string, PullDetail['merge']> = { CLEAN: 'ready', HAS_HOOKS: 'ready', UNSTABLE: 'ready', DIRTY: 'conflicts', BLOCKED: 'blocked', DRAFT: 'blocked', BEHIND: 'behind' }
const METHODS: MergeMethod[] = ['merge', 'squash', 'rebase']

/** One commit speaks for itself. Several are listed, under the name of the branch. */
export function suggestPull(branch: string, commits: Pick<GitCommit, 'subject' | 'body'>[]): { title: string; body: string } {
  // Who helped write a commit is said in the commit.
  const text = (body: string) => body.replace(/^(co-authored-by|signed-off-by):.*$/gim, '').trim()
  if (commits.length === 1) return { title: commits[0]!.subject, body: text(commits[0]!.body) }
  const words = branch.split('/').at(-1)!.replace(/[-_]+/g, ' ').trim()
  return { title: words.charAt(0).toUpperCase() + words.slice(1), body: commits.toReversed().map((c) => `- ${c.subject}`).join('\n') }
}

type Deps = {
  projects: () => Project[]
  gh: Gh
  git: Pick<SourceControl, 'publish' | 'email' | 'changesSince' | 'api'>
  /** The base chosen in its review. */
  baseOf: (worktreeId: string) => Promise<string | null>
  emit: Emit
  now?: () => number
}

/** Through the CLI the user already signed in with, as the inbox does. */
export const runGh = (shell: Promise<Env>): Gh => async (folder, args, input) => {
  const env = { ...(await shell), GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } as Env
  const file = await which('gh', env['PATH'] ?? '')
  if (!file) throw new HiveError('not-installed', 'Install the GitHub CLI (gh) and run "gh auth login" to see pull requests.')
  return new Promise((resolve, reject) => {
    const child = runCommand(file, args, { env, cwd: folder, timeout: input === undefined ? 20_000 : 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        if (/no git remotes|none of the git remotes|not a git repository|Could not resolve to a Repository/i.test(stderr)) return resolve(null)
        return reject(/gh auth login|not logged in|HTTP 401/i.test(stderr)
          ? new HiveError('signed-out', 'The GitHub CLI is signed out. Run "gh auth login".')
          : new GhError(stderr))
      }
      resolve(stdout)
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

/** The pull requests of every project: the open ones, and those that ended in the last week. */
export class Pulls {
  private state: PullsState = { pulls: [], error: null, updatedAt: null }
  private asking: Promise<PullsState> | null = null

  constructor(private readonly deps: Deps) {}

  private now = (): number => (this.deps.now ?? Date.now)()

  private refresh(): Promise<PullsState> {
    return (this.asking ??= this.ask().finally(() => (this.asking = null)))
  }

  /** What is being read may be from before the change. */
  private again = (): Promise<unknown> => (this.asking ?? Promise.resolve()).then(() => this.refresh())

  private async ask(): Promise<PullsState> {
    let error: string | null = null
    const groups = await Promise.all(this.deps.projects().filter((project) => project.isGitRepo).map(async (project) => {
      try {
        const lists = await Promise.all([['--state', 'open', '--limit', '30'], ['--state', 'all', '--limit', '10']].map((args) => this.deps.gh(project.path, ['pr', 'list', '--json', FIELDS, ...args])))
        const rows = new Map(lists.flatMap((list) => (list === null ? [] : (parse(list) as unknown as Row[]))).map((row) => [row.number, row]))
        return [...rows.values()].map((row) => readPull(project.id, row)).filter((pull): pull is PullRequest => pull !== null)
          .filter((pull) => pull.state === 'open' || pull.state === 'draft' || this.now() - pull.updatedAt < RECENT_MS).sort((a, b) => b.number - a.number)
      } catch (reason) {
        error = reason instanceof HiveError ? reason.message : 'GitHub did not answer.'
        // What was known is still the best there is.
        return this.state.pulls.filter((pull) => pull.projectId === project.id)
      }
    }))
    this.state = { pulls: groups.flat(), error, updatedAt: this.now() }
    this.deps.emit('pulls.changed', this.state)
    return this.state
  }

  private project(id: string): Project {
    const found = this.deps.projects().find((p) => p.id === id)
    if (!found) throw new HiveError('not-found', 'That project is no longer in Hive.')
    return found
  }

  private async view(project: Project, which: string, fields: string): Promise<Row> {
    const text = await this.deps.gh(project.path, ['pr', 'view', which, '--json', fields]).catch(refuse)
    if (text === null) throw new HiveError('invalid', 'This project is not on GitHub.')
    return parse(text)
  }

  readonly api: HiveApi['pulls'] = {
    suggest: async (id) => {
      const { base, commits } = await this.deps.git.changesSince(id, await this.deps.baseOf(id))
      const { branch } = await this.deps.git.api.status(id)
      const log = commits ? await this.deps.git.api.log(id, { limit: Math.min(commits, 50), skip: 0 }) : []
      return { ...suggestPull(branch ?? '', log), base: base?.replace(/^origin\//, '') ?? null, draft: false }
    },
    create: async (id, { title, body, base, draft }) => {
      if (typeof title !== 'string' || !title.trim()) throw new HiveError('invalid', 'Write a title first.')
      const project = this.deps.projects().find((p) => p.worktrees.some((w) => w.id === id))
      if (!project) throw new HiveError('not-found', 'That worktree no longer exists.')
      const { branch } = await this.deps.git.api.status(id)
      if (branch && branch === base) throw new HiveError('invalid', `This is ${base} itself. Make a branch for the changes first.`)
      const head = await this.deps.git.publish(id)
      const url = await this.deps.gh(project.path, ['pr', 'create', `--title=${title.trim()}`, '--body-file=-', `--head=${head}`, ...(base ? [`--base=${base}`] : []), ...(draft ? ['--draft'] : [])], body).catch(refuse)
      if (url === null) throw new HiveError('invalid', 'This project is not on GitHub.')
      const number = /\/pull\/(\d+)/.exec(url)?.[1]
      if (!number) throw new HiveError('network', 'GitHub sent an answer Hive could not read.')
      const pull = readPull(project.id, await this.view(project, number, FIELDS))
      if (!pull) throw new HiveError('network', 'GitHub sent an answer Hive could not read.')
      void this.again()
      return pull
    },
    detail: async (projectId, number) => {
      const project = this.project(projectId)
      const [row, repo] = await Promise.all([
        this.view(project, String(Number(number)), `${FIELDS},baseRefName,headRefOid,mergeStateStatus,additions,deletions`),
        this.deps.gh(project.path, ['repo', 'view', '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed']).catch(refuse)
      ])
      const pull = readPull(projectId, row)
      if (!pull) throw new HiveError('network', 'GitHub sent an answer Hive could not read.')
      const allowed = repo === null ? {} : parse(repo)
      return {
        pull, base: s(row.baseRefName), head: s(row.headRefOid), additions: Number(row.additions) || 0, deletions: Number(row.deletions) || 0,
        checks: readChecks(row.statusCheckRollup), merge: MERGE[s(row.mergeStateStatus)] ?? 'unknown',
        methods: METHODS.filter((method) => allowed[method === 'merge' ? 'mergeCommitAllowed' : `${method}MergeAllowed`] === true)
      }
    },
    merge: async (projectId, number, { method, head }) => {
      const project = this.project(projectId)
      if (!METHODS.includes(method) || !/^[0-9a-f]{40,64}$/.test(head)) throw new HiveError('invalid', 'That cannot be merged.')
      // GitHub would sign with the address of the account, which the user may keep out of their commits.
      const primary = project.worktrees.find((w) => w.isPrimary)
      const email = method === 'rebase' || !primary ? null : await this.deps.git.email(primary.id)
      await this.deps.gh(project.path, ['pr', 'merge', String(Number(number)), `--${method}`, `--match-head-commit=${head}`, ...(email ? [`--author-email=${email}`] : [])], '').catch(refuse)
      void this.again()
    },
    list: async () => {
      if (this.state.updatedAt === null || this.now() - this.state.updatedAt > FRESH_MS) void this.refresh()
      return this.state
    },
    refresh: () => this.refresh()
  }
}
