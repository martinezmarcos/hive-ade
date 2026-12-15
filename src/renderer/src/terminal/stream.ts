export type Chunk = { seq: number; data: string }

/** Subscribe before attach. The snapshot covers the prefix of the event stream. */
export function orderedOutput(write: (chunk: Chunk) => void) {
  const pending = new Map<number, Chunk>()
  let last: number | null = null
  function drain() {
    while (last !== null) {
      const next = pending.get(last + 1)
      if (!next) return
      pending.delete(next.seq)
      last = next.seq
      write(next)
    }
  }
  return {
    event(chunk: Chunk) {
      if (last !== null && chunk.seq <= last) return
      pending.set(chunk.seq, chunk)
      drain()
    },
    snapshot(chunk: Chunk) {
      if (last !== null) return
      last = chunk.seq
      for (const seq of pending.keys()) if (seq <= last) pending.delete(seq)
      write(chunk)
      drain()
    }
  }
}
