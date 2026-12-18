import { HiveError, type HiveApi, type Project, type PullRequest, type PullsState } from '@shared/contract'
import { runCommand, which } from './command'
import type { Emit } from './events'
import type { Env } from './shell-env'

/** Opening the view again soon shows what is known instead of asking GitHub once more. */
const FRESH_MS = 45_000
const RECENT_MS = 7 * 86_400_000
const FIELDS = 'number,title,url,headRefName,state,isDraft,reviewDecision,statusCheckRollup,updatedAt'

type Row = Record<string, unknown>
/** Runs `gh pr list` in a folder. Null when the folder has no GitHub repository. */
export type ListPulls = (folder: string, args: string[]) => Promise<Row[] | null>

const s = (value: unknown): string => (typeof value === 'string' ? value : '')

function checksOf(value: unknown): PullRequest['checks'] {
  const checks = (Array.isArray(value) ? value : []) as Row[]
  if (!checks.length) return null
  // A check run has a status and then a conclusion. An older commit status only has a state.
  const results = checks.map((check) => (s(check.status) && s(check.status) !== 'COMPLETED' ? 'PENDING' : s(check.conclusion) || s(check.state)))
  if (results.some((r) => ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(r))) return 'failing'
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

/** Through the CLI the user already signed in with, as the inbox does. */
export const ghList = (shell: Promise<Env>): ListPulls => async (folder, args) => {
  const env = { ...(await shell), GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } as Env
  const file = await which('gh', env['PATH'] ?? '')
  if (!file) throw new HiveError('not-installed', 'Install the GitHub CLI (gh) and run "gh auth login" to see pull requests.')
  return new Promise((resolve, reject) => {
    const child = runCommand(file, ['pr', 'list', '--json', FIELDS, ...args], { env, cwd: folder, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        if (/no git remotes|none of the git remotes|not a git repository|Could not resolve to a Repository/i.test(stderr)) return resolve(null)
        return reject(/gh auth login|not logged in|HTTP 401/i.test(stderr)
          ? new HiveError('signed-out', 'The GitHub CLI is signed out. Run "gh auth login".')
          : new HiveError('network', 'GitHub did not answer.'))
      }
      try {
        resolve(JSON.parse(stdout) as Row[])
      } catch {
        reject(new HiveError('network', 'GitHub sent an answer Hive could not read.'))
      }
    })
    child.stdin?.end()
  })
}

/** The pull requests of every project: the open ones, and those that ended in the last week. */
export class Pulls {
  private state: PullsState = { pulls: [], error: null, updatedAt: null }
  private asking: Promise<PullsState> | null = null

  constructor(private readonly deps: { projects: () => Project[]; list: ListPulls; emit: Emit; now?: () => number }) {}

  private now = (): number => (this.deps.now ?? Date.now)()

  private refresh(): Promise<PullsState> {
    return (this.asking ??= this.ask().finally(() => (this.asking = null)))
  }

  private async ask(): Promise<PullsState> {
    let error: string | null = null
    const groups = await Promise.all(this.deps.projects().filter((project) => project.isGitRepo).map(async (project) => {
      try {
        const lists = await Promise.all([['--state', 'open', '--limit', '30'], ['--state', 'all', '--limit', '10']].map((args) => this.deps.list(project.path, args)))
        const rows = new Map(lists.flatMap((list) => list ?? []).map((row) => [row.number, row]))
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

  readonly api: HiveApi['pulls'] = {
    list: async () => {
      if (this.state.updatedAt === null || this.now() - this.state.updatedAt > FRESH_MS) void this.refresh()
      return this.state
    },
    refresh: () => this.refresh()
  }
}
