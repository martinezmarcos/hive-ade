/** What a program says about itself through OSC 7501, the Program Status Protocol. */
export type Status = {
  /** Null once everything was cleared. */
  state: 'idle' | 'working' | 'blocked' | 'done' | 'error' | null
  /** The records under the root. OpenCode names them after its sessions. */
  ids: string[]
}

const STATES = new Set(['idle', 'working', 'blocked', 'done', 'error'])
const MAX_REPORT = 4096
const MAX_RECORDS = 256
const ID = /^[\w.+-]{1,32}(\/[\w.+-]{1,32}){0,7}$/

/** Answers `?`. It holds nothing a program sent, so a program cannot make the terminal type. */
export const STATUS_REPLY = '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\'

/** Keeps one record per id, as the protocol asks. The root has no name. */
export class StatusBoard {
  private readonly records = new Map<string, NonNullable<Status['state']>>()

  /** False when the report changes nothing. */
  apply(report: string): boolean {
    if (report.length > MAX_REPORT) return false
    const before = JSON.stringify(this.status)
    const pairs = new Map(report.split(':').flatMap((pair) => {
      const at = pair.indexOf('=')
      return at > 0 ? [[pair.slice(0, at).trim(), pair.slice(at + 1).trim()] as const] : []
    }))
    const id = pairs.get('id') ?? ''
    const state = pairs.get('state') ?? ''
    if (pairs.has('id') && (id.length > 128 || !ID.test(id))) return false
    if (state === 'clear') {
      for (const key of [...this.records.keys()]) if (!id || key === id || key.startsWith(`${id}/`)) this.records.delete(key)
    } else if (STATES.has(state)) {
      this.records.delete(id)
      this.records.set(id, state as NonNullable<Status['state']>)
      if (this.records.size > MAX_RECORDS) this.records.delete(this.records.keys().next().value!)
    }
    return JSON.stringify(this.status) !== before
  }

  /** Something that waits for the user matters most, also in a subagent. Then, whether anything still runs. */
  get status(): Status {
    const states = [...this.records.values()]
    const state = (['blocked', 'working'] as const).find((s) => states.includes(s)) ?? this.records.get('') ?? states.at(-1) ?? null
    return { state, ids: [...this.records.keys()].filter(Boolean).sort() }
  }
}
