import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Found } from './logs'

/** OpenCode 2 keeps every message in one SQLite file, with the tokens and its own estimate of the cost. */
export const openCodeDatabase = (home: string, env: NodeJS.ProcessEnv): string =>
  join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'opencode', 'opencode.db')

type Row = { id: string; session_id: string; time_updated: number; data: string; directory: string }

const n = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** Replies changed after `cursor`, finished ones only, and the new cursor. Null when there is no database. */
export async function readOpenCode(path: string, cursor: number): Promise<{ found: Found[]; cursor: number } | null> {
  if (!existsSync(path)) return null
  // Loaded here, so a system without it only loses OpenCode.
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const rows = db
      .prepare(
        `select m.id, m.session_id, m.time_updated, m.data, s.directory from session_message m join session_v2 s on s.id = m.session_id
         where m.type = 'assistant' and m.time_updated > ? order by m.time_updated`
      )
      .all(cursor) as unknown as Row[]
    const found: Found[] = []
    let last = cursor
    for (const row of rows) {
      let data: Record<string, unknown>
      try {
        data = record(JSON.parse(row.data))
      } catch {
        continue
      }
      const time = record(data.time)
      // One still streaming changes again when it ends; the cursor stays before it.
      if (!n(time.completed)) break
      last = row.time_updated
      const tokens = record(data.tokens)
      const cache = record(tokens.cache)
      const model = String(record(data.model).id ?? '')
      if (!model) continue
      found.push({
        key: `opencode:${row.id}`,
        spent: {
          provider: 'opencode', session: row.session_id, model, at: n(time.created) || row.time_updated, folder: row.directory, branch: null,
          input: n(tokens.input), output: n(tokens.output) + n(tokens.reasoning), cacheRead: n(cache.read), cacheWrite: n(cache.write),
          cacheWrite1h: 0, reportedCost: n(data.cost)
        }
      })
    }
    return { found, cursor: last }
  } finally {
    db.close()
  }
}
