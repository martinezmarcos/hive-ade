import type {
  Account, AccountUsage, AgentActivity, AgentId, AgentInfo, Automation, AutomationInput, AutomationRun, AutomationsState, BoardColumn, BotAgent, Card, CardInput, CardOverlap, DiffSource, FileContent, FileDiff, FileEntry, GitBranch, GitCommit,
  GitStatus, Harness, HarnessInput, HarnessModel, InboxCredentials, InboxDetail, InboxProvider, InboxState, MergeMethod, OpenBotChat, OpenBotDelivery, OpenBotModel, OpenBotState, Project, ProviderId, PullDetail, PullInput, PullRequest, PullsState, ReviewChanges, ReviewComment, ReviewDraft, ReviewSent, ReviewTarget, SearchMatch, SignInState, StatsState, StepLine, TerminalInfo, TerminalSnapshot, UiState, Worktree,
  WorktreeLayout
} from './models'
import type { BrowserPick, PickedElement } from './browser'
import type { KeyMatch } from './keybindings'
import type { Settings, SettingsPatch } from './settings'
import type { VoiceState } from './voice'

/**
 * The only way the renderer reaches the system. Calls reject with HiveError.
 * Implementations: the IPC bridge (real) and `shared/fake` (UI work and tests).
 */
export interface HiveApi {
  system: {
    info(): Promise<SystemInfo>
    /** Null when the user cancels. */
    pickFolder(): Promise<string | null>
    /** http and https only. */
    openExternal(url: string): Promise<void>
    /** An image without text is saved to a temporary PNG, and this is its path. */
    readClipboard(): Promise<string>
    writeClipboard(text: string): Promise<void>
    window(action: 'minimize' | 'toggle-maximize' | 'close'): Promise<void>
    /** Installed font families. Empty where the system cannot list them, so always allow typing a name. */
    fonts(): Promise<FontFamily[]>
    /** The file of the picture behind the window, in a format the browser decodes. Null where it cannot be known: then count on any brightness. */
    wallpaper(): Promise<Uint8Array | null>
    /** Where the window is on its display. Follow it with `window.moved`. */
    placement(): Promise<WindowPlacement>
    /** Shows one now, whatever the settings and the focus say. Rejects when the system has none. The desktop may still hide it. */
    testNotification(): Promise<void>
    /** Closes Hive and opens it again. Terminals keep running. Save what is pending first. */
    restart(): Promise<void>
  }
  ui: {
    get(): Promise<UiState>
    save(state: UiState): Promise<void>
  }
  projects: {
    list(): Promise<Project[]>
    add(path: string): Promise<Project>
    /** Forgets the project. Never deletes files. */
    remove(projectId: string): Promise<void>
    update(projectId: string, patch: Partial<Pick<Project, 'name' | 'color' | 'collapsed' | 'setup' | 'folder'>>): Promise<Project>
    /** Projects of one folder stay together, whatever the order says. */
    reorder(projectIds: string[]): Promise<void>
  }
  worktrees: {
    /** Also runs the setup of the project. Its terminal is in the layout of the new worktree from the start. */
    create(input: { projectId: string; name: string; branch: string; baseRef: string | null }): Promise<Worktree>
    /** Changes the display name only. An empty name restores the folder name. */
    rename(worktreeId: string, name: string): Promise<void>
    /** Rejects with `dirty` when there are uncommitted changes and `force` is false. Keeps the branch. */
    remove(worktreeId: string, options: { force: boolean }): Promise<void>
    /** Runs one of `general.openIn`, by name, with the worktree's folder as its last argument. */
    openIn(worktreeId: string, name: string): Promise<void>
    getLayout(worktreeId: string): Promise<WorktreeLayout>
    saveLayout(worktreeId: string, layout: WorktreeLayout): Promise<void>
  }
  terminals: {
    list(): Promise<TerminalInfo[]>
    create(input: CreateTerminal): Promise<TerminalInfo>
    /** Starts `terminal.data` events for this window. */
    attach(terminalId: string): Promise<TerminalSnapshot>
    detach(terminalId: string): Promise<void>
    write(terminalId: string, data: string): Promise<void>
    /** Report each `seq` once xterm has parsed it. Output pauses when too much is unconfirmed. */
    ack(terminalId: string, seq: number): Promise<void>
    resize(terminalId: string, cols: number, rows: number): Promise<void>
    rename(terminalId: string, title: string): Promise<void>
    /** Forgets the scrollback, so a later attach does not bring it back. */
    clear(terminalId: string): Promise<void>
    /**
     * Ends the process and forgets the terminal. With `keep`, `reopen` can bring it back: the process
     * goes on for a minute while Hive is open, and its screen and conversation stay, also after a restart.
     */
    close(terminalId: string, options?: { keep?: boolean }): Promise<void>
    /**
     * Moves the agent the user typed into this shell to the account in use: ends it and starts it again in
     * the same shell. Claude Code goes on with its conversation. Does nothing when there is nothing to move,
     * and rejects with `conflict` when the agent does not give the terminal back. Linux only.
     */
    useAccount(terminalId: string): Promise<void>
    /** Brings back a terminal closed with `keep`, under the same id. Rejects with `not-found` when there is nothing left of it. */
    reopen(terminalId: string): Promise<TerminalInfo>
  }
  pulls: {
    /** Answers at once with what is known, and asks GitHub when that is old. `pulls.changed` brings the news. */
    list(): Promise<PullsState>
    refresh(): Promise<PullsState>
    /** What to fill the form with, from the commits. */
    suggest(worktreeId: string): Promise<PullInput>
    /** Publishes the branch, with its commits, and opens the pull request. What is not committed stays out: say so first. `conflict` when it has one. */
    create(worktreeId: string, input: PullInput): Promise<PullRequest>
    detail(projectId: string, number: number): Promise<PullDetail>
    /** Merges on GitHub. `head` is the commit the user saw: `conflict` when there are new ones. Local branches stay as they are. */
    merge(projectId: string, number: number, input: { method: MergeMethod; head: string }): Promise<void>
  }
  activity: {
    /** Also agents the user typed into a plain shell. `activity.changed` comes only while watching, so pair it with `unwatch`. */
    watch(): Promise<AgentActivity[]>
    unwatch(): Promise<void>
    /** All the output of one step. */
    log(activityId: string, stepId: string): Promise<StepLine[]>
    /** Picks an option by position. Rejects with `invalid` when the question is no longer open. */
    answer(activityId: string, questionId: string, option: number): Promise<void>
  }
  openbot: {
    /** `openbot.changed` comes only while watching, so pair it with `unwatch`. Notifications do not need it. */
    watch(): Promise<OpenBotState>
    unwatch(): Promise<void>
    /** All the output of one step. Rejects with `not-found` when it is no longer kept. */
    log(agentId: string, stepId: string): Promise<StepLine[]>
    /** The last `limit` messages, 1 to 500. It works for any agent, also while OpenBot is closed. */
    chat(agentId: string, limit: number): Promise<OpenBotChat>
    /** The same, of a channel or a thread. The `readMark` of a thread is of no use. */
    channel(channelId: string, limit: number): Promise<OpenBotChat>
    thread(threadId: string, limit: number): Promise<OpenBotChat>
    /** Up to the `readMark` of a chat that was shown, so what came later stays unread. OpenBot keeps its own marks and does not see this one. */
    markRead(agentOrChannelId: string, readMark: number): Promise<void>
    /** Brings the app to the front, or starts it. It cannot be sent to one agent. */
    open(): Promise<void>
    /** Every question of the request by its id, with one or more labels, or what was typed. `conflict`: it is no longer pending. */
    answer(agentId: string, requestId: string, answers: Record<string, string[]>): Promise<void>
    /** Only for an approval that is in the current state, so nobody accepts what was not shown. */
    decide(agentId: string, requestId: string, decision: 'accept' | 'decline'): Promise<void>
    /**
     * Queues a message. It starts once the agent ends what it is doing.
     * Gives the `deliveryId` its message has in the chat, or null when OpenBot did not say.
     */
    send(agentId: string, text: string): Promise<string | null>
    /** How a sent message goes, also before it is in the chat. `not-found`: OpenBot has not written it yet, or not any more. */
    delivery(agentId: string, deliveryId: string): Promise<OpenBotDelivery>
    /** The models its agents use or have used, the most recent first. OpenBot has no list to ask for, so another may exist. */
    models(): Promise<OpenBotModel[]>
    /**
     * Only for a `reachable` agent. While it works, it takes effect after that. Null keeps the effort when the model has it, and takes the usual one of the model when not.
     * `conflict` when OpenBot refuses: its message then says which ones there are, in the language of OpenBot.
     */
    setModel(agentId: string, choice: OpenBotModel & { effort: string | null }): Promise<void>
    /** The agent forgets the chat so far. The messages stay. Only for a `reachable` agent. `conflict` while it works or has messages waiting. */
    newChat(agentId: string): Promise<void>
    /** Runs it now, also when paused. Only for a `reachable` agent. `conflict`: it already runs, or OpenBot refused. */
    runRoutine(agentId: string, routineId: string): Promise<void>
    /** Pauses it or turns it on again. Only for a `reachable` agent. */
    setRoutineActive(agentId: string, routineId: string, active: boolean): Promise<void>
  }
  agents: {
    list(): Promise<AgentInfo[]>
    refresh(): Promise<AgentInfo[]>
  }
  accounts: {
    list(): Promise<Account[]>
    setActive(accountId: string): Promise<void>
    rename(accountId: string, label: string): Promise<void>
    /** Managed accounts only. */
    remove(accountId: string): Promise<void>
    /** Progress arrives as `accounts.signIn` events with this id. */
    startSignIn(provider: ProviderId): Promise<{ signInId: string }>
    cancelSignIn(signInId: string): Promise<void>
  }
  usage: {
    list(): Promise<AccountUsage[]>
    refresh(accountId?: string): Promise<void>
  }
  /** Tokens and estimated cost from the agents' logs, across every account, plus what Hive saw them do. */
  stats: {
    get(): Promise<StatsState>
    /** Reads what the logs gained since the last look. */
    refresh(): Promise<void>
  }
  files: {
    list(worktreeId: string, path: string): Promise<FileEntry[]>
    read(worktreeId: string, path: string): Promise<FileContent>
    /** Rejects with `conflict` when the file changed since `version`. Null creates a new file. */
    write(worktreeId: string, path: string, text: string, version: string | null): Promise<{ version: string }>
    createFolder(worktreeId: string, path: string): Promise<void>
    rename(worktreeId: string, from: string, to: string): Promise<void>
    /** Moves to the system trash. */
    trash(worktreeId: string, path: string): Promise<void>
    /** Shows it selected in the file manager of the system. An empty path opens the worktree itself. */
    reveal(worktreeId: string, path: string): Promise<void>
    /** Fuzzy match over file names, for Go to File. */
    find(worktreeId: string, query: string, limit: number): Promise<string[]>
    search(worktreeId: string, query: SearchQuery): Promise<{ matches: SearchMatch[]; truncated: boolean }>
  }
  git: {
    status(worktreeId: string): Promise<GitStatus>
    diff(worktreeId: string, path: string, source: DiffSource): Promise<FileDiff>
    stage(worktreeId: string, paths: string[]): Promise<void>
    unstage(worktreeId: string, paths: string[]): Promise<void>
    /** Throws away unstaged changes. Untracked files go to the trash. Confirm first. */
    discard(worktreeId: string, paths: string[]): Promise<void>
    commit(worktreeId: string, message: string, options: { amend: boolean }): Promise<GitCommit>
    suggestMessage(worktreeId: string): Promise<string>
    branches(worktreeId: string): Promise<GitBranch[]>
    /** A remote branch gets a local one that tracks it. Rejects with `dirty` when changes are in the way. */
    checkout(worktreeId: string, branch: string): Promise<void>
    createBranch(worktreeId: string, name: string, from: string | null): Promise<void>
    /** Rejects with `dirty` when it has commits found nowhere else and `force` is false. */
    deleteBranch(worktreeId: string, name: string, options: { force: boolean }): Promise<void>
    log(worktreeId: string, options: { limit: number; skip: number }): Promise<GitCommit[]>
    commitFiles(worktreeId: string, hash: string): Promise<GitStatus['staged']>
    fetch(worktreeId: string): Promise<void>
    /** Fast-forward only. */
    pull(worktreeId: string): Promise<void>
    /** Sets the upstream on the first push. Never forces. */
    push(worktreeId: string): Promise<void>
  }
  review: {
    /** Read it again on `git.changed` and `files.changed`, and when the base changes. One file is `git.diff` with `since`. */
    changes(worktreeId: string, options?: { /** Only what changed since the last review was sent. `commits` is 0 then. Rejects with `not-found` when Git no longer has that moment. */ sinceLast?: boolean }): Promise<ReviewChanges>
    get(worktreeId: string): Promise<ReviewDraft>
    /** A branch of `git.branches`, or null for the one Hive finds. */
    setBase(worktreeId: string, base: string | null): Promise<void>
    /** Adds it, or replaces the one with its id. */
    saveComment(worktreeId: string, comment: ReviewComment): Promise<void>
    removeComments(worktreeId: string, commentIds: string[]): Promise<void>
    /**
     * Sends every comment as one message, with `note` above them if there is one, and removes them once submitted.
     * A new agent gets a terminal that needs a tab. An open one has to be idle or done: `conflict`
     * means it is busy or asking something.
     */
    send(worktreeId: string, target: ReviewTarget, note: string): Promise<ReviewSent>
  }
  /**
   * Pages are `<webview>` elements of the window, where `system.info` says `embedsPages`. `contentsId` is the
   * `getWebContentsId()` of one. Anything else is `not-found`.
   */
  browser: {
    /**
     * Lets the user click an element of the page, which does not get that click. Null when it ended without one:
     * Escape, `cancelPick`, another `pick` on it, or the page went elsewhere or closed. Call `focus()` of the
     * `<webview>` first, which only the window can do. Otherwise Escape goes to the window, and it has to cancel.
     * Rejects with `conflict`, and a message for the user, while the page loads or when it does not respond.
     */
    pick(contentsId: number): Promise<BrowserPick | null>
    cancelPick(contentsId: number): Promise<void>
    /**
     * Sends `pickMessage(comment, element)`, of `@shared/browser`. Show that text first. `target` works as in
     * `review.send`, and so does `conflict`.
     */
    send(worktreeId: string, target: ReviewTarget, comment: string, element: PickedElement): Promise<ReviewSent>
    /** Forgets sign-ins, cookies and everything else pages stored. Open pages load again. */
    clearData(): Promise<void>
  }
  inbox: {
    get(): Promise<InboxState>
    refresh(): Promise<void>
    /** Checks the credentials with the service before keeping them. */
    connect(provider: InboxProvider, credentials: InboxCredentials): Promise<void>
    disconnect(provider: InboxProvider): Promise<void>
    detail(itemId: string): Promise<InboxDetail>
    /** Visible to everyone who can see the item. */
    comment(itemId: string, text: string): Promise<void>
    markRead(itemIds: string[]): Promise<void>
  }
  automations: {
    list(): Promise<AutomationsState>
    /** A null id creates one. */
    save(id: string | null, input: AutomationInput): Promise<Automation>
    remove(id: string): Promise<void>
    /** Starts it now, also when it is paused. */
    run(id: string): Promise<AutomationRun>
  }
  /**
   * The order of the list is the order on the board. Cards also move by themselves: to `doing` when their agent
   * works, to `review` when it ends, and to `done` when their pull request is merged.
   */
  board: {
    list(): Promise<Card[]>
    /** A null id creates one, at the end of `todo`. Another project makes it forget where it was started. */
    save(id: string | null, input: CardInput): Promise<Card>
    /** Before that card of the column, or at its end. */
    move(id: string, column: BoardColumn, beforeId: string | null): Promise<void>
    /** Worktrees and terminals stay. `conflict` while one is starting. */
    remove(ids: string[]): Promise<void>
    /**
     * Opens its agent with the card as the first message, in its worktree, which is made the first time.
     * The terminal needs a tab. `conflict` while an agent of it is open.
     */
    start(id: string): Promise<Card>
    /**
     * Cards in progress or in review whose work touches the same files, committed or not. No event says when
     * this changes, so ask again every some seconds while the board is on screen.
     */
    overlaps(): Promise<CardOverlap[]>
  }
  /** Bots and teams. `HARNESS_PRESETS` has some to start from. */
  harnesses: {
    /**
     * Goes on with its last conversation: in the terminal where it is open, or in a new one, in the worktree where it
     * was. Without one it starts in `worktreeId`, and rejects with `invalid` when that is null.
     */
    open(id: string, worktreeId: string | null): Promise<TerminalInfo>
    list(): Promise<Harness[]>
    /** A null id creates one. Agents that are open keep what they started with until they start again. */
    save(id: string | null, input: HarnessInput): Promise<Harness>
    /** Rejects with `conflict` while an open terminal works with it. */
    remove(id: string): Promise<void>
    /**
     * Asks the agent, in about a second. Rejects when it is not installed or does not say; the aliases of Claude Code work
     * anyway. Without an account, for the one in use. Codex has none to choose, and gives an empty list.
     */
    models(agentId: BotAgent, accountId?: string): Promise<HarnessModel[]>
  }
  /** Dictation, all of it on this computer. */
  voice: {
    get(): Promise<VoiceState>
    /** What the language in settings needs. Resolves once it is ready. Progress arrives as events. */
    download(): Promise<void>
    /** Deletes what was downloaded, for every language. */
    remove(): Promise<void>
    /** Begins to listen in the language of settings, and gives the id of this dictation. Another one ends. Rejects with `not-installed` before the download. */
    start(): Promise<string>
    /**
     * The next piece of audio: mono samples from -1 to 1, `VOICE_RATE` a second, up to `VOICE_MAX_SECONDS` in all.
     * Gives everything said so far, in one line. Its last words may change with what comes, and stay after `last`.
     */
    hear(id: string, audio: Float32Array, last: boolean): Promise<string>
    cancel(id: string): Promise<void>
  }
  updates: {
    get(): Promise<UpdateState>
    /** Looks now. Rejects with `network` when it cannot. */
    check(): Promise<void>
    /** Resolves once the new version is ready to install. Progress arrives as events. */
    download(): Promise<void>
    /** Installs it, closes Hive and opens the new one. The system may ask for a password. Save what is pending first. */
    install(): Promise<void>
  }
  settings: {
    get(): Promise<Settings>
    update(patch: SettingsPatch): Promise<Settings>
    reset(section: keyof Settings): Promise<Settings>
  }
  /** Returns the unsubscribe function. */
  on<E extends HiveEventName>(event: E, listener: (payload: HiveEvents[E]) => void): () => void
}

export type SystemInfo = {
  platform: 'linux' | 'darwin' | 'win32'
  appVersion: string
  home: string
  /** Whether this window was created transparent. */
  transparentWindow: boolean
  /** The window is opaque because the system cannot blur behind it. The page may paint the wallpaper itself. */
  paintsWallpaper: boolean
  /** The system can blur the windows behind this one, when `appearance.glassShows` asks. */
  blursWindows: boolean
  /** That blur stays while Hive has no focus. Otherwise it turns grey. */
  keepsBlur: boolean
  /** `<webview>` works. False in a plain browser, where a page can only be a drawing. */
  embedsPages: boolean
}

/** In CSS px. `x` and `y` are from the corner of the display, and negative when the window goes past it. */
export type WindowPlacement = { x: number; y: number; displayWidth: number; displayHeight: number }

export type UpdateState = {
  phase: 'none' | 'available' | 'downloading' | 'ready' | 'installing'
  /** The new one. Null when there is none. */
  version: string | null
  /** While it downloads. */
  percent: number | null
  /** False for a copy that cannot update itself. */
  supported: boolean
}

export type FontFamily = { name: string; monospace: boolean }

export type CreateTerminal = {
  worktreeId: string
  cols: number
  rows: number
  /** Null opens a plain shell. */
  agentId: AgentId | null
  /** Typed into the shell once it is ready. Ignored for agents. */
  command?: string
  /** The login the agent runs with. Without it, the one of its harness, or the one in use. Rejects with `not-found` when Hive no longer has it. */
  accountId?: string
  /** Only with the agent it is for. Rejects with `invalid` in a project it is not for. `continueFrom` brings the one of that terminal. */
  harnessId?: string
  /** Opened for one task, such as a card or an automation, so it is not the conversation the user has with its bot. */
  task?: boolean
  /** First message for an agent. Ignored for shells. */
  prompt?: string
  /** Goes on with the conversation of this terminal, when its agent told Hive which one it is. */
  continueFrom?: string
}

export type SearchQuery = { text: string; regex: boolean; caseSensitive: boolean; limit: number }

export type HiveEvents = {
  'projects.changed': Project[]
  'terminal.data': { terminalId: string; data: string; seq: number }
  /** Title, size, agent state or exit. */
  'terminal.changed': TerminalInfo
  'terminal.closed': { terminalId: string }
  /** An agent opened another one. It belongs in the same tab, beside `besideId`. Comes after its `terminal.changed`. */
  'terminal.opened': { terminalId: string; worktreeId: string; besideId: string; direction: 'row' | 'column' }
  /** The user clicked a notification about it. */
  'terminal.reveal': { terminalId: string; worktreeId: string }
  'pulls.changed': PullsState
  'activity.changed': AgentActivity[]
  'openbot.changed': OpenBotState
  /** The user clicked a notification about this agent of OpenBot, or about one of its routines. */
  'openbot.reveal': { agentId: string; routineId: string | null }
  'agents.changed': AgentInfo[]
  'accounts.changed': Account[]
  'accounts.signIn': { signInId: string; provider: ProviderId; state: SignInState }
  'usage.changed': AccountUsage[]
  /** At most every few seconds. */
  'stats.changed': StatsState
  /** Refetch what is on screen for this worktree. */
  'files.changed': { worktreeId: string; paths: string[] }
  'git.changed': { worktreeId: string }
  'review.changed': { worktreeId: string; draft: ReviewDraft }
  /** A shortcut of Hive pressed while a page had the focus. The page did not get it, and neither did this window. */
  'browser.shortcut': { contentsId: number } & KeyMatch
  /** The page tried to download a file, and Hive does not. */
  'browser.downloadBlocked': { contentsId: number }
  'inbox.changed': InboxState
  'automations.changed': AutomationsState
  'board.changed': Card[]
  'harnesses.changed': Harness[]
  /** Read it again with `system.wallpaper`. */
  'wallpaper.changed': null
  /** Only while the page paints the wallpaper. Comes many times a second during a drag. */
  'window.moved': WindowPlacement
  'settings.changed': Settings
  'updates.changed': UpdateState
  /** Also when another language is chosen. */
  'voice.changed': VoiceState
}
export type HiveEventName = keyof HiveEvents

export type HiveErrorCode =
  | 'not-found' | 'invalid' | 'conflict' | 'dirty' | 'not-installed' | 'signed-out' | 'network' | 'git' | 'internal'

export class HiveError extends Error {
  readonly code: HiveErrorCode
  constructor(code: HiveErrorCode, message: string) {
    super(message)
    this.name = 'HiveError'
    this.code = code
  }
}
