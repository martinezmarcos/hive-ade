import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { newTurn, type Turn } from './steps'

type Read = (line: string, turn: Turn, full?: boolean) => void

/** A long conversation can be tens of megabytes, and the current turn is at its end. */
const FIRST_READ = 4 * 1024 * 1024

/** Reads what a conversation file gained since the last time. */
export class Follower {
  turn = newTurn()
  private offset = 0
  private rest: Buffer = Buffer.alloc(0)

  constructor(readonly path: string, private readonly read: Read) {}

  async update(): Promise<void> {
    const file = await open(this.path).catch(() => null)
    if (!file) return
    try {
      const { size } = await file.stat()
      if (size < this.offset) {
        this.turn = newTurn()
        this.offset = 0
        this.rest = Buffer.alloc(0)
      }
      const skipped = this.offset === 0 && size > FIRST_READ
      if (skipped) this.offset = size - FIRST_READ
      if (size === this.offset) return
      const { buffer, bytesRead } = await file.read(Buffer.alloc(size - this.offset), 0, size - this.offset, this.offset)
      this.offset += bytesRead
      // Split as bytes: a read may end inside a character.
      const data = Buffer.concat([this.rest, buffer.subarray(0, bytesRead)])
      const end = data.lastIndexOf(10)
      this.rest = Buffer.from(data.subarray(end + 1))
      const lines = data.toString('utf8', 0, Math.max(0, end)).split('\n')
      // The first one was cut in half.
      if (skipped) lines.shift()
      for (const line of lines) this.read(line, this.turn)
    } finally {
      await file.close()
    }
  }

  /** The whole file again, keeping every line of output. */
  async full(): Promise<Turn> {
    const turn = newTurn()
    for await (const line of createInterface({ input: createReadStream(this.path), crlfDelay: Infinity })) this.read(line, turn, true)
    return turn
  }
}

/** The end of a file that is still being written. `cut` when there was more before it. */
export async function tailOf(path: string, bytes = 16 * 1024): Promise<{ text: string; cut: boolean }> {
  const file = await open(path).catch(() => null)
  if (!file) return { text: '', cut: false }
  try {
    const { size } = await file.stat()
    const from = Math.max(0, size - bytes)
    const { buffer, bytesRead } = await file.read(Buffer.alloc(size - from), 0, size - from, from)
    const text = buffer.toString('utf8', 0, bytesRead)
    // The first line was cut in half.
    return { text: from ? text.slice(text.indexOf('\n') + 1) : text, cut: from > 0 }
  } finally {
    await file.close()
  }
}
