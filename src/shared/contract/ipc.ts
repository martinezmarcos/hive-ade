import type { HiveApi, HiveErrorCode, HiveEventName } from './api'

export type Namespace = Exclude<keyof HiveApi, 'on'>

type MethodTable = { [N in Namespace]: { [M in keyof HiveApi[N]]: true } }

/** Every callable method. The type makes a missing or extra entry a compile error. */
export const METHODS: MethodTable = {
  system: { info: true, pickFolder: true, openExternal: true, readClipboard: true, writeClipboard: true, window: true, fonts: true, wallpaper: true, placement: true, testNotification: true, restart: true },
  ui: { get: true, save: true },
  projects: { list: true, add: true, remove: true, update: true, reorder: true },
  worktrees: { create: true, rename: true, remove: true, openIn: true, getLayout: true, saveLayout: true },
  terminals: {
    list: true, create: true, attach: true, detach: true, write: true, ack: true, resize: true, rename: true, clear: true,
    close: true, reopen: true, useAccount: true
  },
  pulls: { list: true, refresh: true, suggest: true, create: true, detail: true, merge: true },
  activity: { watch: true, unwatch: true, log: true, answer: true },
  openbot: { watch: true, unwatch: true, log: true, chat: true, channel: true, thread: true, models: true, setModel: true, newChat: true, markRead: true, open: true, answer: true, decide: true, send: true, delivery: true, runRoutine: true, setRoutineActive: true },
  agents: { list: true, refresh: true },
  accounts: { list: true, setActive: true, rename: true, remove: true, startSignIn: true, cancelSignIn: true },
  usage: { list: true, refresh: true },
  stats: { get: true, refresh: true },
  files: {
    list: true, read: true, write: true, createFolder: true, rename: true, trash: true, reveal: true, find: true, search: true
  },
  git: {
    status: true, diff: true, stage: true, unstage: true, discard: true, commit: true, suggestMessage: true,
    branches: true, checkout: true, createBranch: true, deleteBranch: true, log: true, commitFiles: true,
    fetch: true, pull: true, push: true
  },
  review: { changes: true, get: true, setBase: true, saveComment: true, removeComments: true, send: true },
  browser: { pick: true, cancelPick: true, send: true, clearData: true },
  inbox: { get: true, refresh: true, connect: true, disconnect: true, detail: true, comment: true, markRead: true },
  automations: { list: true, save: true, remove: true, run: true },
  board: { list: true, save: true, move: true, remove: true, start: true, overlaps: true },
  harnesses: { open: true, list: true, save: true, remove: true, models: true },
  voice: { get: true, download: true, remove: true, start: true, hear: true, cancel: true },
  updates: { get: true, check: true, download: true, install: true },
  settings: { get: true, update: true, reset: true }
}

const EVENTS: Record<HiveEventName, true> = {
  'projects.changed': true,
  'terminal.data': true,
  'terminal.changed': true,
  'terminal.closed': true,
  'terminal.opened': true,
  'terminal.reveal': true,
  'pulls.changed': true,
  'activity.changed': true,
  'openbot.changed': true,
  'openbot.reveal': true,
  'agents.changed': true,
  'accounts.changed': true,
  'accounts.signIn': true,
  'usage.changed': true,
  'stats.changed': true,
  'files.changed': true,
  'git.changed': true,
  'review.changed': true,
  'browser.shortcut': true,
  'browser.downloadBlocked': true,
  'inbox.changed': true,
  'automations.changed': true,
  'board.changed': true,
  'harnesses.changed': true,
  'wallpaper.changed': true,
  'window.moved': true,
  'settings.changed': true,
  'updates.changed': true,
  'voice.changed': true
}
export const EVENT_NAMES = Object.keys(EVENTS) as HiveEventName[]

export const CALL_CHANNEL = 'hive:call'
export const eventChannel = (event: HiveEventName): string => `hive:event:${event}`

/** Electron drops custom error fields, so results travel in an envelope. */
export type CallResult = { ok: true; value: unknown } | { ok: false; code: HiveErrorCode; message: string }

/** What the preload exposes as `window.hiveBridge`. */
export type HiveBridge = {
  call(namespace: string, method: string, args: unknown[]): Promise<CallResult>
  on(event: string, listener: (payload: unknown) => void): () => void
}

export const isMethod = (namespace: unknown, method: unknown): boolean =>
  typeof namespace === 'string' &&
  typeof method === 'string' &&
  Object.hasOwn(METHODS, namespace) &&
  Object.hasOwn(METHODS[namespace as Namespace], method)
