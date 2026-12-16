import { create } from 'zustand'
import type { FileStatus, GitStatus } from '@shared/contract'
import { hive } from '../api'

type Entry = { status: GitStatus | null; error: string }
export const useGit = create<Record<string, Entry>>(() => ({}))
const asked = new Map<string, number>()

export async function refreshGit(id: string) {
  const turn = (asked.get(id) ?? 0) + 1
  asked.set(id, turn)
  let entry: Entry
  try {
    entry = { status: await hive.git.status(id), error: '' }
  } catch (error) {
    entry = {
      status: useGit.getState()[id]?.status ?? null,
      error: error instanceof Error ? error.message : String(error)
    }
  }
  // A slow answer must not cover a newer one.
  if (asked.get(id) === turn) useGit.setState({ [id]: entry })
}
/** Keeps one worktree's status fresh while something shows it. */
export function watchGit(id: string) {
  const off = hive.on('git.changed', (e) => {
    if (e.worktreeId === id) void refreshGit(id)
  })
  void refreshGit(id)
  return off
}

export const STATUS_LETTER: Record<FileStatus, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  untracked: 'U',
  conflicted: '!'
}
/** Status per file, plus a mark on every folder above a change. */
export function pathStatuses(status: GitStatus | null | undefined) {
  const files = new Map<string, FileStatus>()
  const folders = new Set<string>()
  for (const change of [...(status?.staged ?? []), ...(status?.unstaged ?? [])]) {
    files.set(change.path, change.status)
    const parts = change.path.split('/')
    while (parts.pop() && parts.length) folders.add(parts.join('/'))
  }
  return { files, folders }
}
