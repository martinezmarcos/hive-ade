import { randomBytes } from 'node:crypto'
import { open, readdir, readFile, readlink, stat } from 'node:fs/promises'
import { basename, join, normalize } from 'node:path'

/** An id OpenCode accepts for a session it has not created yet. Over 32 characters it would report a hash instead. */
export const newOpenCodeSession = (): string => `ses_${randomBytes(12).toString('hex')}`

const ROLLOUT = /^rollout-.+-([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})\.jsonl$/

async function family(pid: number, depth = 4): Promise<number[]> {
  if (!depth) return [pid]
  const threads = await readdir(`/proc/${pid}/task`).catch(() => [])
  const lists = await Promise.all(threads.map((t) => readFile(`/proc/${pid}/task/${t}/children`, 'utf8').catch(() => '')))
  const children = [...new Set(lists.join(' ').split(/\s+/).filter(Boolean).map(Number))]
  return [pid, ...(await Promise.all(children.map((child) => family(child, depth - 1)))).flat()]
}

/** Subagents write their own file, and going on with one of those would lose the conversation itself. */
async function isSubagent(path: string): Promise<boolean> {
  const file = await open(path).catch(() => null)
  if (!file) return true
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0)
    return /"thread_source":\s*"subagent"|"source":\s*\{\s*"subagent"/.test(buffer.toString('utf8', 0, bytesRead))
  } finally {
    await file.close()
  }
}

/**
 * The conversation a running Codex is in. It does not say, but it keeps the file it writes the
 * conversation to open. Null where there is no /proc, and before the first message.
 */
export async function codexConversation(pid: number): Promise<string | null> {
  const found: { name: string; id: string }[] = []
  for (const process of await family(pid)) {
    const folder = `/proc/${process}/fd`
    for (const fd of await readdir(folder).catch(() => [])) {
      const path = await readlink(`${folder}/${fd}`).catch(() => '')
      const name = basename(path)
      const id = ROLLOUT.exec(name)?.[1]
      if (id && !(await isSubagent(path))) found.push({ name, id })
    }
  }
  // The name starts with the date, so the last is the one opened last.
  return found.sort((a, b) => a.name.localeCompare(b.name)).at(-1)?.id ?? null
}

/**
 * The same where no process can be asked: the one conversation started in this folder since the
 * terminal was, that no other terminal has. Null when there are several, because a wrong guess
 * would put the user in another conversation.
 */
export async function newestCodexConversation(home: string, cwd: string, since: number, taken: Set<string | null>): Promise<string | null> {
  const same = (path: unknown) => typeof path === 'string' && normalize(path).toLowerCase() === normalize(cwd).toLowerCase()
  const found: string[] = []
  // Folders are named after the day, which may have changed since.
  for (let day = new Date(since).setHours(12, 0, 0, 0); day <= Date.now() + 86_400_000; day += 86_400_000) {
    const at = new Date(day)
    const folder = join(home, 'sessions', String(at.getFullYear()), String(at.getMonth() + 1).padStart(2, '0'), String(at.getDate()).padStart(2, '0'))
    for (const name of await readdir(folder).catch(() => [])) {
      const id = ROLLOUT.exec(name)?.[1]
      if (!id || taken.has(id)) continue
      const path = join(folder, name)
      if ((await stat(path)).birthtimeMs < since - 1_000 || (await isSubagent(path))) continue
      if (same(await folderOf(path))) found.push(id)
    }
  }
  return found.length === 1 ? found[0]! : null
}

async function folderOf(path: string): Promise<string | null> {
  const file = await open(path)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0)
    const text = /"cwd":("(?:[^"\\]|\\.)*")/.exec(buffer.toString('utf8', 0, bytesRead))?.[1]
    return text ? (JSON.parse(text) as string) : null
  } finally {
    await file.close()
  }
}
