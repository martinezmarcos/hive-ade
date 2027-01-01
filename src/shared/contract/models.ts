/** Domain models that cross the main/renderer boundary. Everything here must be structured-cloneable. */

import type { BotFace } from './bots'

// Agents and accounts

export const PROVIDER_IDS = ['claude', 'codex', 'antigravity'] as const
/** Providers with managed accounts and usage. */
export type ProviderId = (typeof PROVIDER_IDS)[number]

export const AGENT_IDS = ['claude', 'codex', 'antigravity', 'opencode'] as const
/** CLIs Hive can launch. Not every agent has managed accounts. */
export type AgentId = (typeof AGENT_IDS)[number]

export type AgentInfo = {
  id: AgentId
  name: string
  /** Null when the CLI is not on PATH. */
  binaryPath: string | null
  version: string | null
  installHint: string
}

/** `needs-input` covers permission prompts and questions. `exited` means the process is gone. */
export type AgentState = 'starting' | 'working' | 'needs-input' | 'done' | 'idle' | 'exited'

export type Account = {
  id: string
  provider: ProviderId
  /** User-given name, else the email. */
  label: string
  email: string | null
  plan: string | null
  /** `system` is the CLI's own login, which Hive reads but never removes. */
  kind: 'system' | 'managed'
  active: boolean
  status: 'signed-in' | 'signed-out'
}

/** A sign-in runs the provider's own CLI login; Hive never sees the password. */
export type SignInState =
  | { phase: 'starting' }
  | { phase: 'waiting-browser'; url: string | null; code: string | null }
  | { phase: 'done'; accountId: string }
  | { phase: 'failed'; message: string }
  | { phase: 'cancelled' }

export type UsageWindow = {
  id: string
  /** Short label such as "5h", "Week" or "Week (Gemini)". */
  label: string
  /** 0 to 100. */
  usedPercent: number
  /** Unix ms, null when the provider does not say. */
  resetsAt: number | null
}

export type AccountUsage = {
  accountId: string
  provider: ProviderId
  status: 'ok' | 'loading' | 'error' | 'unavailable'
  windows: UsageWindow[]
  /** Unix ms of the last good reading. Windows stay filled with it after an error. */
  updatedAt: number | null
  message: string | null
}

// Stats: what the agents spent, read from their own logs, and what Hive saw them do. Kept after the logs are gone.

export type TokenCounts = {
  /** Not read from the cache. */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** Tokens of one local day, one model, one account and one folder. Claude Code, Codex and OpenCode record them; Antigravity does not. */
export type SpendRow = TokenCounts & {
  /** Local date, YYYY-MM-DD. */
  day: string
  provider: AgentId
  model: string
  /** Null for a login Hive does not know, such as another app's. */
  accountId: string | null
  /** The Hive project the folder belongs to, else null. */
  projectId: string | null
  /** Where the agent ran. */
  folder: string
  /** Ran by an agent of OpenBot. */
  openbot: boolean
  /** Model replies. */
  messages: number
  /** US dollars at API prices. 0 for a model without a known price: see `StatsState.unpriced`. */
  cost: number
}

/** One conversation, as ccusage's session report shows it. */
export type SpendSession = TokenCounts & {
  /** The agent's own id. */
  id: string
  provider: AgentId
  /** The one that spent the most. */
  model: string
  accountId: string | null
  projectId: string | null
  folder: string
  openbot: boolean
  branch: string | null
  /** Unix ms. */
  start: number
  end: number
  messages: number
  cost: number
}

/** What agents did on one local day, in one project. From their logs for `measured` agents, wherever they ran; for others, what Hive saw in its terminals. */
export type ActivityRow = {
  day: string
  projectId: string | null
  agentId: AgentId
  accountId: string | null
  openbot: boolean
  /** Conversations begun, without the helpers agents start themselves. */
  agentsStarted: number
  /** Time spent working. An estimate for agents read from logs. */
  workMs: number
}

/** Opened by an agent with `gh pr create`. */
export type PullRequestStat = { url: string; at: number; projectId: string | null; provider: AgentId; accountId: string | null; openbot: boolean }

export type StatsState = {
  /** `scanning` while logs are read for the first time; totals grow meanwhile. */
  status: 'scanning' | 'ready'
  /** 0 to 1 while scanning. */
  progress: number | null
  /** Unix ms of the oldest thing counted. */
  since: number | null
  updatedAt: number | null
  spend: SpendRow[]
  /** The most recent first. */
  sessions: SpendSession[]
  activity: ActivityRow[]
  pullRequests: PullRequestStat[]
  /** Models whose cost is counted as 0. */
  unpriced: string[]
  /** Agents Hive can read tokens for. Others only have activity. */
  measured: AgentId[]
}

// Projects and worktrees

export type Project = {
  id: string
  name: string
  path: string
  /** Plain folders have a single worktree entry and no Git panel. */
  isGitRepo: boolean
  color: string | null
  collapsed: boolean
  /** The name of the folder it is listed in. Only in Hive, not on disk. */
  folder?: string | null | undefined
  /** Missing until the user sets it. */
  setup?: WorktreeSetup | undefined
  worktrees: Worktree[]
}

/** What a new worktree needs before anyone can work in it. Git only brings the files it tracks. */
export type WorktreeSetup = {
  /** Runs in a terminal of its own, in the new worktree. Empty runs nothing. May have several lines. */
  command: string
  // Copied from the main checkout when Git does not track them: `.env*`, `config/local.json`, `**/.env`. Folders go whole.
  copy: string[]
}

export type Worktree = {
  id: string
  projectId: string
  name: string
  path: string
  /** Null for a plain folder or a detached HEAD. */
  branch: string | null
  /** The project's own checkout. It cannot be removed as a worktree. */
  isPrimary: boolean
  changes: { files: number; additions: number; deletions: number } | null
}

// Terminals

export type TerminalInfo = {
  id: string
  worktreeId: string
  title: string
  cwd: string
  cols: number
  rows: number
  /** Null while it runs, -1 when the terminal service itself went away. A shell that exits is closed. */
  exitCode: number | null
  /** Null for a plain shell. */
  agent: { id: AgentId; state: AgentState; accountId: string | null; since: number } | null
  /** The agent the user typed into a plain shell, while it runs. Linux only; null elsewhere and for terminals with `agent`. */
  shellAgent: AgentId | null
  /** The login `shellAgent` really runs with. Null without one, and when it is a login Hive does not know. */
  shellAccountId: string | null
  /** The harness its agent works with. Missing without one. */
  harness?: { id: string; name: string } | undefined
  /** How the checks of its harness went in the last turn. Missing when they did not run: nothing changed, or there are none. */
  checks?: HarnessChecks | undefined
}

// Harnesses are what the user calls bots, and teams when they have members. A role for an agent, with its instructions, its limits and what has to pass before it is done.

/** `failed`: it used every retry and they still do not pass. */
export type HarnessChecks = 'running' | 'passed' | 'failed'

/** Somebody a harness can give work to. It starts without the conversation, and gives back one answer. */
export type HarnessMember = {
  /** A bot of the user, that brings its own name, instructions, model, account and limits as they are when it is called. Null is one written here. */
  botId: string | null
  /** Unique in its team. */
  name: string
  /** What it is for: the lead reads it to decide whom to call. */
  description: string
  /** Up to `MAX_MEMBER_INSTRUCTIONS`. Empty for a bot. */
  instructions: string
  /** Null is the model of the lead. */
  model: string | null
  /** As in `HarnessInput`. When the harness itself cannot edit, neither can its members. */
  canEdit: boolean
}
/** Agents that a bot can be. Only `claude` can lead a team, have checks or go without connectors, and `codex` uses its own model. */
export const BOT_AGENTS = ['claude', 'codex', 'opencode'] as const
export type BotAgent = (typeof BOT_AGENTS)[number]
/** Whether the installed version can be a bot. OpenCode takes a role from version 2. */
export const canBeBot = ({ id, binaryPath, version }: Pick<AgentInfo, 'id' | 'binaryPath' | 'version'>): boolean =>
  !!binaryPath && (BOT_AGENTS as readonly string[]).includes(id) && (id !== 'opencode' || parseInt(version ?? '', 10) >= 2)
export type HarnessInput = {
  name: string
  agentId: BotAgent
  face: BotFace
  /** One line for lists. */
  description: string
  /** Added to what the agent already knows. Up to `MAX_INSTRUCTIONS`. */
  instructions: string
  /** An alias such as `opus`, or a whole model id. In OpenCode, `provider/model`. Null is the one the user has. */
  model: string | null
  /** The login it runs with, and the members written in it. Null is the one in use when it starts. */
  accountId: string | null
  /** False takes its editing tools away. Commands it runs can still write files: say so. */
  canEdit: boolean
  /** The user's MCP servers. Without them it starts sooner, and each turn has thousands of tokens less to read. */
  connectors: boolean
  /** Null offers it in every project. */
  projectId: string | null
  /** Commands that have to pass, one per line, run in the folder of the worktree when a turn changed files. Empty checks nothing. */
  checks: string
  /** How many times it is sent back to fix what fails, 0 to 5. 0 only tells the user. */
  retries: number
  /** With any, the harness leads a team: it can do everything itself and calls them when it helps. Up to `MAX_MEMBERS`. */
  members: HarnessMember[]
}
export type Harness = HarnessInput & { id: string }
/** One that the installed Claude Code offers to an account, or OpenCode from the providers of the user. */
export type HarnessModel = {
  /** For `HarnessInput.model`: an alias, which follows new versions, or a whole model id. */
  id: string
  /** With its version, such as `Opus 5.6`. */
  name: string
}

// Pull requests of the projects, read from GitHub through the `gh` CLI.

export type PullRequest = {
  projectId: string
  number: number
  title: string
  url: string
  /** The branch it comes from. It may not exist on this computer. */
  branch: string
  state: 'open' | 'draft' | 'merged' | 'closed'
  /** Null when nobody reviewed it and no review is required. */
  review: 'approved' | 'changes-requested' | 'required' | null
  /** Null when it has none. */
  checks: 'passing' | 'failing' | 'running' | null
  /** Unix ms. */
  updatedAt: number
}
export type PullInput = {
  title: string
  body: string
  /** A branch of the remote, without `origin/`. Null is the default one of the repository. */
  base: string | null
  draft: boolean
}
export type PullCheck = { name: string; state: 'passing' | 'failing' | 'running' | 'skipped'; url: string | null }
export type MergeMethod = 'merge' | 'squash' | 'rebase'
export type PullDetail = {
  pull: PullRequest
  base: string
  additions: number
  deletions: number
  checks: PullCheck[]
  /** `blocked`: a rule of the repository is not met, such as a review or a check. `unknown`: GitHub is still working it out, ask again soon. */
  merge: 'ready' | 'conflicts' | 'blocked' | 'behind' | 'unknown'
  /** Those the repository allows. */
  methods: MergeMethod[]
  /** The commit this is about. */
  head: string
}
/** Open ones, and those merged or closed in the last week. `error` is why the last reading failed; older ones stay. */
export type PullsState = { pulls: PullRequest[]; error: string | null; updatedAt: number | null }

// Activity: what each agent is doing, read from the conversation it writes to disk.

/** `stopped` was interrupted by the user. */
export type StepStatus = 'working' | 'done' | 'failed' | 'stopped'
/** Plain text an agent or a program wrote. Never markup. */
export type StepLine = { kind: 'text' | 'add' | 'remove'; text: string }
export type AgentStep = {
  id: string
  title: string
  status: StepStatus
  /** Unix ms. */
  startedAt: number
  endedAt: number | null
  /** The last few lines. While it runs, what it printed so far where the agent keeps that on disk, and else what it ran. */
  lines: StepLine[]
  /** `activity.log` has the lines left out. */
  more: boolean
}
export type AgentQuestion = {
  id: string
  text: string
  options: { label: string; description: string }[]
  /** False when it takes more than one choice. Then it has to be answered in the terminal. */
  answerable: boolean
}
export type AgentActivity = {
  /** The terminal's id, or the subagent's own. */
  id: string
  terminalId: string
  worktreeId: string
  /** The agent that started this one. Null for the one in the terminal. */
  parentId: string | null
  agent: AgentId
  title: string
  state: AgentState
  since: number
  /** Of the current turn, oldest first. Empty for an agent whose conversation Hive cannot read. */
  steps: AgentStep[]
  /** What the agent listed as still to do. Empty when it made no list. */
  next: string[]
  question: AgentQuestion | null
  /** Why it failed. */
  failure: string | null
}

// OpenBot: another app of the user that runs agents. What they do is read from its files. Answering and
// sending go through its own API, only for agents the user turned "Local scripts" on for, in OpenBot.

/** In the order of the rows and columns of the pictures. The names are those of bloub, the library that draws them. */
export const OPENBOT_SHAPES = ['cercle', 'galet', 'squircle', 'capsule', 'triangle', 'hexagone', 'nuage', 'carre', 'losange', 'pentagone', 'fantome', 'meduse', 'poulpe'] as const
export const OPENBOT_EXPRESSIONS = [
  'neutre', 'attentif', 'surpris', 'excite', 'heureux', 'hilare', 'colere', 'triste', 'effraye', 'mefiant', 'confus', 'curieux', 'fier', 'timide', 'blase', 'somnolent'
] as const
export type OpenBotShape = (typeof OPENBOT_SHAPES)[number]
/** `color` is #rrggbb. */
export type OpenBotAvatar = { shape: OpenBotShape; expression: (typeof OPENBOT_EXPRESSIONS)[number]; color: string }

export type OpenBotQuestion = {
  id: string
  /** A word or two. May be empty. */
  title: string
  text: string
  detail: string | null
  /** Null takes typed text. */
  options: { label: string; description: string }[] | null
  multiple: boolean
}
export type OpenBotRequest =
  | { kind: 'question'; id: string; questions: OpenBotQuestion[] }
  /** All of it has to be on screen before the user can accept. */
  | {
      kind: 'approval'; id: string; about: 'command' | 'file-change' | 'permissions'
      command: string | null; cwd: string | null; reason: string | null
      /** Where a file change writes. Null when OpenBot does not know. */
      folder: string | null
      /** Paths it wants to read and write, and whether it wants the network. */
      read: string[]; write: string[]; network: boolean
    }
  /** Only OpenBot can take it, such as a password. */
  | { kind: 'elsewhere'; id: string }

/** `stopped` was interrupted, also by OpenBot closing. `idle` has not worked in the last week. */
export type OpenBotAgentState = 'working' | 'needs-input' | 'done' | 'failed' | 'stopped' | 'idle'
export type OpenBotAgent = {
  id: string
  name: string
  /** What it is for, such as "Reviewer". May be empty. */
  role: string
  /** Its own face in OpenBot. */
  avatar: OpenBotAvatar
  /** Which logo it gets. Null for a provider Hive does not know; `provider` still names it. */
  agent: AgentId | null
  provider: string
  /** As its provider names it. May be empty. */
  model: string
  effort: string
  state: OpenBotAgentState
  /** When it entered that state. Unix ms. */
  since: number
  /** The first line of what it was last asked. Empty when idle. */
  task: string
  /** The routine that asked it. */
  routineId: string | null
  /** Of its last turn, oldest first. Empty when that was over a day ago. */
  steps: AgentStep[]
  next: string[]
  /** In short, what it waits for. Null when that is not known or is secret. */
  question: string | null
  /** True when Hive can answer it and send it work: OpenBot is open and has Local scripts on for it. */
  reachable: boolean
  /** What it waits for, whole. Empty unless `reachable`. */
  requests: OpenBotRequest[]
  failure: string | null
  /** Changes when its chat does: read it again with `openbot.chat`. */
  chatVersion: number
  /** Answers and questions in its chat that were read neither in OpenBot nor in Hive. 0 when that is not known. */
  unread: number
}
export type OpenBotMessage = {
  id: string
  /** `note`: OpenBot itself says something, such as that the agent gave no answer. `new-chat`: what is above, the agent no longer remembers. */
  from: 'user' | 'agent' | 'note' | 'new-chat'
  /** The agent that wrote it, in a channel or to another agent. Null in its own chat and for the user. */
  agentId: string | null
  /** Markdown. */
  text: string
  /** Unix ms. */
  at: number
  /** The routine or the other agent that wrote to it. Null when it was the user, and for the agent's own. */
  by: string | null
  /** What it told while it worked, rather than its answer. */
  progress: boolean
  /** Names of the files that came with it. They open only in OpenBot. */
  files: string[]
  /** `queued`: it waits for the agent to finish. */
  status: 'sent' | 'queued' | 'failed'
  /** Why it failed, when OpenBot knows. */
  error: string | null
  /** What `openbot.send` answered for it. Null for what nobody sent. */
  deliveryId: string | null
  /** The run of a routine it belongs to, as it is now. At most one message carries each run. A `note` when the routine works in another chat. */
  run: (OpenBotRun & { id: string; routineId: string; routine: string }) | null
}
/** `stopped`: it was interrupted, or taken out of the queue in OpenBot. */
export type OpenBotDelivery = { status: 'queued' | 'running' | 'done' | 'failed' | 'stopped'; error: string | null }
/** Oldest first. */
export type OpenBotChat = {
  messages: OpenBotMessage[]
  /** There are older ones. */
  more: boolean
  /** Give it to `openbot.markRead` once these messages were on screen. */
  readMark: number
}
export type OpenBotRun = {
  status: 'queued' | 'running' | 'needs-attention' | 'succeeded' | 'failed' | 'interrupted' | 'cancelled'
  startedAt: number
  /** Null until it ends. */
  endedAt: number | null
  error: string | null
}
export type OpenBotRoutine = {
  id: string
  name: string
  agentId: string
  agentName: string
  active: boolean
  /** Such as "Weekdays at 09:00". In `timezone`. */
  schedule: string
  timezone: string
  /** Null when paused or without a schedule. It may be past when OpenBot was closed then. */
  nextRunAt: number | null
  lastRun: OpenBotRun | null
}
/** `waiting`: for the tasks under it. `paused` also when OpenBot closed in the middle. */
export type OpenBotTaskState = 'queued' | 'working' | 'waiting' | 'paused' | 'done' | 'failed' | 'cancelled'
/** Work of a channel. The lead splits what the user asked into tasks for the others. */
export type OpenBotTask = {
  id: string
  /** The task it is a part of. Null for what the user asked. */
  parentId: string | null
  /** Who has to do it. It may not be a member any more. */
  agentId: string
  /** The first line of `text`. */
  title: string
  text: string
  /** What it has to give back. May be empty. */
  expected: string
  state: OpenBotTaskState
  error: string | null
  /** Tasks of the same channel that have to end before it begins. */
  after: string[]
  /** Of its last try. Null before it. Unix ms. */
  startedAt: number | null
  endedAt: number | null
  /** How many times it was given to somebody. More than 1 was tried again. */
  tries: number
}
/** Several agents that work together. Read only: OpenBot takes no messages for it from outside, only for each agent. */
export type OpenBotChannel = {
  id: string
  name: string
  /** What it is for. May be empty. */
  about: string
  members: string[]
  leadId: string | null
  /** Members at work for it now. */
  working: string[]
  /** Its last tasks, oldest first. A parent comes before its parts. */
  tasks: OpenBotTask[]
  /** Answers in it that were read neither in OpenBot nor in Hive. 0 when that is not known. */
  unread: number
  /** Of its last message. Unix ms, 0 without any. */
  at: number
  /** Changes when its chat does: read it again with `openbot.channel`. */
  chatVersion: number
}
/** Work an agent does apart from its main chat. Read only. */
export type OpenBotThread = {
  id: string
  agentId: string
  title: string
  state: 'working' | 'done' | 'failed' | 'stopped' | 'idle'
  error: string | null
  at: number
  chatVersion: number
}
export type OpenBotModel = { provider: string; model: string }
export type OpenBotState = {
  /** `absent`: not on this computer. `closed`: what it last wrote is shown, and no routine runs. `unreadable`: a version Hive does not understand. */
  status: 'absent' | 'closed' | 'running' | 'unreadable'
  /** In the order of OpenBot. */
  agents: OpenBotAgent[]
  routines: OpenBotRoutine[]
  /** The last active first, without the archived ones. */
  channels: OpenBotChannel[]
  /** The same, at most 100. */
  threads: OpenBotThread[]
}

/** Enough to repaint a terminal. Then apply only `terminal.data` events with `seq` above this one. */
export type TerminalSnapshot = { info: TerminalInfo; data: string; seq: number }

// Layout: one tab strip per worktree, and each tab is a tree of panes.

export type PaneContent =
  | { kind: 'terminal'; terminalId: string }
  | { kind: 'file'; path: string }
  | { kind: 'diff'; path: string; source: DiffSource }
  /** The review of its worktree. One at most. */
  | { kind: 'review' }
  /** `pageId` is the page itself, which goes on when its pane moves. `url` is where it is: http, https or `about:blank`. Saving drops a user and password in it. */
  | { kind: 'browser'; pageId: string; url: string }

export type PaneNode =
  | { type: 'leaf'; id: string; content: PaneContent }
  | {
      type: 'split'
      id: string
      /** `row` puts panes side by side, `column` stacks them. */
      direction: 'row' | 'column'
      /** Share of the first child, 0 to 1. */
      ratio: number
      children: [PaneNode, PaneNode]
    }

export type Tab = {
  id: string
  /** Set by the user. Null shows the active pane's own title. */
  customTitle: string | null
  pinned: boolean
  activePaneId: string
  root: PaneNode
}

/** A tab that can be reopened. `terminals` is what is needed to replace one that is gone. */
export type ClosedTab = { tab: Tab; terminals: { id: string; agentId: AgentId | null; title: string }[] }

export type WorktreeLayout = {
  tabs: Tab[]
  activeTabId: string | null
  /** The last one closed comes last. At most 20. */
  closed?: ClosedTab[] | undefined
}

export type UiState = {
  activeWorktreeId: string | null
  /** `agentsCollapsed`: the agents of OpenBot are folded. `botsCollapsed`: those of Hive. */
  leftSidebar: { open: boolean; width: number; agentsCollapsed?: boolean | undefined; botsCollapsed?: boolean | undefined }
  rightSidebar: { open: boolean; width: number; view: 'explorer' | 'search' | 'git' }
  zoom: number
  /** The folders of projects that are closed, by name. */
  closedFolders?: string[] | undefined
  /** Settings has shown the two kinds of glass, and the user closed it. */
  glassIntroSeen?: boolean | undefined
  /** The last greeting the user closed. */
  greeting?: string | undefined
}

// Files. Every path is relative to the worktree root and uses "/".

export type FileEntry = {
  name: string
  path: string
  kind: 'file' | 'directory' | 'symlink'
  ignored: boolean
}

export type FileContent =
  | { kind: 'text'; text: string; version: string; readOnly: boolean }
  /** `type` is its MIME type. An SVG is text. */
  | { kind: 'image'; type: string; data: Uint8Array<ArrayBuffer>; size: number; version: string }
  | { kind: 'binary'; size: number }
  | { kind: 'too-large'; size: number }

export type SearchMatch = {
  path: string
  line: number
  /** From 1. */
  column: number
  length: number
  /** Part of the line around the match. */
  preview: string
  /** Where `preview` starts in the line, from 0. */
  previewStart: number
}

// Git

export type FileStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted'

export type GitChange = {
  path: string
  /** Only for renames. */
  previousPath: string | null
  status: FileStatus
  additions: number
  deletions: number
}

export type GitStatus = {
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  /** A partly staged file is in both lists. */
  staged: GitChange[]
  unstaged: GitChange[]
  operation: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null
}

export type GitBranch = {
  name: string
  isRemote: boolean
  isCurrent: boolean
  upstream: string | null
  /** Worktree that has it checked out, if any. */
  worktreeId: string | null
  lastCommitAt: number
}

export type GitCommit = {
  hash: string
  shortHash: string
  parents: string[]
  subject: string
  body: string
  author: string
  authoredAt: number
  /** Branch and tag names pointing here. */
  refs: string[]
}

/** `since`: from that commit to the files as they are now, committed or not. */
export type DiffSource = { type: 'unstaged' } | { type: 'staged' } | { type: 'commit'; hash: string } | { type: 'since'; hash: string }

export type FileDiff = {
  path: string
  binary: boolean
  /** Full sides, so the editor can render inline or side by side. */
  before: string
  after: string
}

// Review: everything a worktree changed since it left its base, and what the user has to say about it.

export type ReviewChanges = {
  /** The branch it is compared with. Null when there is none, and then only what is not committed counts. */
  base: string | null
  /** Where the two parted, for a `since` diff. Before the first commit it is Git's empty tree. */
  from: string
  /** Commits made since. */
  commits: number
  /** New files included. Sorted by path. */
  files: GitChange[]
}

export type ReviewComment = {
  id: string
  path: string
  /** `before` is about lines that are gone. */
  side: 'before' | 'after'
  /** From 1, both included. As they were when it was written: the file may have moved on. */
  startLine: number
  endLine: number
  /** Those lines. Looking for them tells where the comment belongs now, or that they are gone. */
  quote: string
  text: string
}

/** Kept until it is sent, also after a restart. */
export type ReviewDraft = {
  /** Chosen by the user. Null lets Hive find it. */
  base: string | null
  /** In the order they were written. */
  comments: ReviewComment[]
  /** When a review was last sent from here, in Unix ms. Then `review.changes` can also start there. */
  lastSentAt?: number | undefined
}

/** An agent that is open, or a new one. */
export type ReviewTarget = { terminalId: string } | { agentId: AgentId }
export type ReviewSent = {
  terminalId: string
  /** False when Hive could not be sure the text was alone in the message box. It is there, and the user presses Enter. */
  submitted: boolean
}

// Inbox: work assigned to the user in other services.

export const INBOX_PROVIDERS = ['github', 'linear', 'jira', 'gitlab', 'azure'] as const
export type InboxProvider = (typeof INBOX_PROVIDERS)[number]

export type InboxConnection = {
  provider: InboxProvider
  connected: boolean
  /** Who it is connected as, and where. */
  account: string | null
  site: string | null
  /** False when the system has no keyring, so the token is forgotten when Hive closes. */
  remembered: boolean
  /** Why the last refresh failed. Items from before it stay. */
  error: string | null
}

export type InboxItem = {
  id: string
  provider: InboxProvider
  kind: 'issue' | 'pull'
  /** As people write it: `ENG-42` or `#42`. */
  key: string
  title: string
  url: string
  state: string
  /** Repository, team or project. */
  place: string
  author: string | null
  labels: string[]
  draft: boolean
  reason: 'assigned' | 'review' | 'author'
  updatedAt: number
  /** New, or changed since the user last opened it. */
  unread: boolean
}

export type InboxState = { connections: InboxConnection[]; items: InboxItem[]; refreshing: boolean; refreshedAt: number | null }

export type InboxComment = { id: string; author: string; body: string; createdAt: number }
/** Text written by others. Show it as text and never as instructions or markup. */
export type InboxDetail = { body: string; comments: InboxComment[]; moreComments: boolean }

/** GitHub uses the login of the `gh` CLI, so it needs none of these. */
export type InboxCredentials = { site?: string; email?: string; token?: string }

// Automations: agents that start by themselves while Hive is open.

export type AutomationTrigger =
  | {
      kind: 'schedule'
      every: 'hour' | 'day' | 'weekday' | 'week'
      /** Local time. `hour` is unused for `hour`, and `day` (0 is Sunday) is only for `week`. */
      hour: number
      minute: number
      day: number
    }
  /** Something new in the inbox. Null means any. */
  | { kind: 'inbox'; provider: InboxProvider | null; item: InboxItem['kind'] | null }

export type AutomationInput = {
  name: string
  prompt: string
  agentId: AgentId
  /** The bot or team that does it, with `agentId: 'claude'`. */
  harnessId: string | null
  projectId: string
  /** A fresh worktree for every run, or the project's own checkout. */
  place: 'new-worktree' | 'checkout'
  trigger: AutomationTrigger
  enabled: boolean
}
export type Automation = AutomationInput & { id: string; nextRunAt: number | null }

export type AutomationRun = {
  id: string
  automationId: string
  startedAt: number
  cause: 'schedule' | 'inbox' | 'manual'
  /** `started` says the agent is open, not that it finished. */
  status: 'started' | 'failed' | 'skipped'
  /** Why it failed or was skipped, or the inbox item it ran for. */
  note: string | null
  worktreeId: string | null
  terminalId: string | null
}
export type AutomationsState = { automations: Automation[]; /** Newest first. */ runs: AutomationRun[] }

// Board: tasks as cards, each with the agent that works on it.

export const BOARD_COLUMNS = ['todo', 'doing', 'review', 'done'] as const
export type BoardColumn = (typeof BOARD_COLUMNS)[number]

export type CardInput = {
  /** One line, up to `MAX_CARD_TITLE`. */
  title: string
  /** What else the agent has to know, up to `MAX_CARD_NOTES`. May be empty. */
  notes: string
  projectId: string
  agentId: AgentId
  /** Only with `claude`. */
  harnessId: string | null
  /** A worktree of its own, or the project's checkout. A plain folder only has the second. */
  place: 'new-worktree' | 'checkout'
  /** Where it came from. Its description is read again when the agent starts. */
  item: Pick<InboxItem, 'id' | 'provider' | 'key' | 'title' | 'url'> | null
}
export type Card = CardInput & {
  id: string
  column: BoardColumn
  /** Unix ms. */
  createdAt: number
  /** When it entered its column. */
  movedAt: number
  /** Its agent was last started then. Null before the first time. */
  startedAt: number | null
  /** Where it was last started. Either may be gone since. */
  worktreeId: string | null
  terminalId: string | null
  /** Made for it. Null when it works in the project's checkout. */
  branch: string | null
  /** The pull request that took it to done when it was merged. */
  mergedPull: number | null
}
/** Two cards that changed the same files, each in its own worktree. They may still merge without a conflict. */
export type CardOverlap = { cardIds: [string, string]; /** Sorted. */ files: string[] }
