import { create } from 'zustand'
import { VOICE_MAX_SECONDS, type VoiceState } from '@shared/contract'
import { hive } from '../api'
import { typed } from '../terminal/session'
import { report, run, settingsWrites } from './data'
import { record } from './microphone'

type Dictation = {
  model: VoiceState
  /** `ending` is while the last words are still on their way. */
  phase: 'idle' | 'starting' | 'listening' | 'ending'
  /** Whether the dialog with the voice settings is open. */
  setup: boolean
}
export const useVoice = create<Dictation>(() => ({ model: { phase: 'missing', percent: null, bytes: 0 }, phase: 'idle', setup: false }))

/** Text goes where the dictation began, also when another tab is on screen by then. */
type Current = {
  terminalId: string
  id: string | null
  release: (() => void) | null
  limit: ReturnType<typeof setTimeout> | undefined
  /** Heard and not sent yet. */
  waiting: Float32Array[]
  sending: Promise<void> | null
  /** What is in the terminal because of this dictation. */
  written: string
}
let current: Current | null = null

export function connectVoice() {
  let seen = false
  const off = hive.on('voice.changed', (model) => {
    seen = true
    useVoice.setState({ model })
  })
  hive.voice.get().then((model) => {
    if (!seen) useVoice.setState({ model })
  }, report)
  // What was written is no longer at the end of the line, or was just sent. It stays as it is.
  const stop = (terminalId: string) => {
    if (current?.terminalId === terminalId) leave(current)
  }
  typed.add(stop)
  return () => {
    off()
    typed.delete(stop)
    cancelDictation()
  }
}

export const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`

/** The keys that turn one text into the other, at the end of a line: Backspace for what changed, and the rest. */
export function correction(from: string, to: string): string {
  const [a, b] = [[...from], [...to]]
  let same = 0
  while (same < a.length && a[same] === b[same]) same++
  return '\x7f'.repeat(a.length - same) + b.slice(same).join('')
}

async function write(mine: Current, text: string) {
  const keys = correction(mine.written, text)
  mine.written = text
  if (keys) await hive.terminals.write(mine.terminalId, keys)
}

function take(mine: Current): Float32Array {
  const all = new Float32Array(mine.waiting.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of mine.waiting.splice(0)) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** One piece at a time. What is heard meanwhile goes in the next one. */
function send(mine: Current) {
  if (mine.sending || !mine.id || !mine.waiting.length || current !== mine || useVoice.getState().phase === 'ending') return
  mine.sending = hive.voice.hear(mine.id, take(mine), false)
    .then(async (text) => {
      if (current === mine) await write(mine, text)
    })
    .catch((error: unknown) => {
      if (current !== mine) return
      leave(mine)
      report(error)
    })
    .finally(() => {
      mine.sending = null
      send(mine)
    })
}

/** Stops to listen, and leaves in the terminal what is there. */
function leave(mine: Current) {
  clearTimeout(mine.limit)
  mine.release?.()
  if (mine.id) void hive.voice.cancel(mine.id).catch(() => {})
  if (current !== mine) return
  current = null
  useVoice.setState({ phase: 'idle' })
}

async function start(terminalId: string) {
  // A language that was just chosen may not have reached main yet.
  await settingsWrites.flush()
  // The first time there is a language to choose, and its model to download.
  if ((await hive.voice.get()).phase !== 'ready') return useVoice.setState({ setup: true })
  if (current) return
  const mine: Current = (current = { terminalId, id: null, release: null, limit: undefined, waiting: [], sending: null, written: '' })
  useVoice.setState({ phase: 'starting' })
  try {
    mine.id = await hive.voice.start()
    mine.release = await record((samples) => {
      mine.waiting.push(samples)
      send(mine)
    }, () => run(finish()))
    // Cancelled while the system was opening the microphone.
    if (current !== mine) return leave(mine)
    mine.limit = setTimeout(() => run(finish()), VOICE_MAX_SECONDS * 1000)
    useVoice.setState({ phase: 'listening' })
  } catch (error) {
    if (current !== mine) return
    leave(mine)
    throw error
  }
}

async function finish() {
  const mine = current
  if (!mine?.id || useVoice.getState().phase !== 'listening') return
  clearTimeout(mine.limit)
  mine.release?.()
  useVoice.setState({ phase: 'ending' })
  try {
    await mine.sending
    if (current !== mine) return
    const text = await hive.voice.hear(mine.id, take(mine), true)
    if (current !== mine) return
    if (!text) {
      await write(mine, '')
      throw new Error('No speech was heard. Check which microphone the system uses.')
    }
    // Never with Enter: the user reads it first. The space is for what is said next.
    await write(mine, text + ' ')
  } finally {
    if (current === mine) {
      current = null
      useVoice.setState({ phase: 'idle' })
    }
  }
}

/** Starts to listen for this terminal, or ends. False when there is nothing to do. */
export function toggleDictation(terminalId: string | null): boolean {
  if (current) run(finish())
  else if (terminalId) run(start(terminalId))
  else return false
  return true
}

/** Takes back what it wrote. False when nobody was dictating. */
export function cancelDictation(): boolean {
  const mine = current
  if (!mine) return false
  leave(mine)
  run(write(mine, ''))
  return true
}
