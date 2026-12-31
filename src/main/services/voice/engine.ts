import { VOICE_RATE } from '@shared/contract'

/** The part of TinyASR's C API (include/tinyasr.h, Apache 2.0) that Hive calls. Pointers are numbers. */
type Exports = {
  memory: WebAssembly.Memory
  tinyasr_alloc(size: number): number
  tinyasr_dealloc(at: number, size: number): void
  tinyasr_load(model: number, modelSize: number, speech: number, speechSize: number, error: number, errorSize: number): number
  tinyasr_session_new(models: number, language: number, clock: number, beam: number, lowCpu: number, error: number, errorSize: number): number
  tinyasr_session_set_context(session: number, title: number, description: number, caption: number, score: number): void
  tinyasr_session_push(session: number, samples: number, count: number): number
  tinyasr_session_finish(session: number): number
  tinyasr_session_free(session: number): void
}
type Word = { text: string; join?: boolean }
/** What a session says after each piece of audio. There are other types, which Hive has no use for. */
export type SpeechEvent = { type: string; words?: Word[]; open?: Word[]; tail?: Word[] }

const ERROR_SIZE = 512
/** Speech that starts at once is lost without some quiet before it (dkaraush/tinyasr#107). */
const QUIET = VOICE_RATE / 2

/** Spoken text is typed into a terminal, where a line break or an escape would do something. */
export const oneLine = (text: string): string => text.replace(/[\s\p{Cc}]+/gu, ' ').trim()

/** Fewer words than this may well be a noise that it took for speech at first. */
const LOST_WORDS = 3

/** Puts together what a session says. Words are open, and may still change, until their sentence is done. */
export class Transcript {
  private done: Word[] = []
  private open: Word[] = []

  take(events: SpeechEvent[]): string {
    const { done, open } = this
    const before = done.length
    for (const event of events) {
      if (event.type === 'commit') {
        done.push(...(event.words ?? []))
        this.open = []
      } else if (event.type === 'partial') this.open = [...(event.open ?? []), ...(event.tail ?? [])]
    }
    // Its last look at a sentence of fast speech can come back empty (dkaraush/tinyasr#91). Then the user keeps what they saw.
    if (open.length >= LOST_WORDS && done.length + this.open.length <= before) done.push(...open)
    // It writes dots where it thinks that the sentence goes on.
    return oneLine([...done, ...this.open].map((w) => (w.join ? w.text : ` ${w.text}`)).join('')).replace(/(\.\.\.|…)$/, '')
  }
}

export class Engine {
  private constructor(private readonly wasm: Exports, private readonly models: number) {}

  static async load(code: Uint8Array<ArrayBuffer>, speech: Uint8Array, model: Uint8Array): Promise<Engine> {
    const { instance } = await WebAssembly.instantiate(code, { env: { now: () => performance.now() / 1000 } })
    const wasm = instance.exports as unknown as Exports
    const models = lend(wasm, [model, speech, new Uint8Array(ERROR_SIZE)], ([modelAt, speechAt, errorAt]) => {
      const loaded = wasm.tinyasr_load(modelAt!, model.length, speechAt!, speech.length, errorAt!, ERROR_SIZE)
      if (!loaded) throw new Error(textAt(wasm, errorAt!))
      return loaded
    })
    return new Engine(wasm, models)
  }

  /** `vocabulary` makes those words more likely. */
  listen(language: string, vocabulary: string): Listener {
    const { wasm } = this
    const session = lend(wasm, [cString(language), cString(vocabulary), new Uint8Array(ERROR_SIZE)], ([languageAt, vocabularyAt, errorAt]) => {
      const opened = wasm.tinyasr_session_new(this.models, languageAt!, 0, 0, 0, errorAt!, ERROR_SIZE)
      if (!opened) throw new Error(textAt(wasm, errorAt!))
      if (vocabulary) wasm.tinyasr_session_set_context(opened, vocabularyAt!, 0, 0, 0)
      return opened
    })
    const transcript = new Transcript()
    const read = (at: number) => transcript.take(at ? (JSON.parse(textAt(wasm, at)) as SpeechEvent[]) : [])
    const hear = (audio: Float32Array) =>
      lend(wasm, [new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength)], ([at]) => read(wasm.tinyasr_session_push(session, at!, audio.length)))
    hear(new Float32Array(QUIET))
    return {
      hear,
      finish: () => {
        hear(new Float32Array(QUIET))
        return read(wasm.tinyasr_session_finish(session))
      },
      close: () => wasm.tinyasr_session_free(session)
    }
  }
}

/** One dictation. Both give all the text so far, where the last words may be others than a moment ago. */
export type Listener = { hear(audio: Float32Array): string; finish(): string; close(): void }

const cString = (text: string) => new TextEncoder().encode(`${text}\0`)

/** Its memory moves when it grows, so it is looked up again every time. */
function textAt(wasm: Exports, at: number): string {
  const memory = new Uint8Array(wasm.memory.buffer)
  return new TextDecoder().decode(memory.subarray(at, memory.indexOf(0, at)))
}

/** Copies them into its memory for as long as `use` runs. */
function lend<T>(wasm: Exports, parts: Uint8Array[], use: (at: number[]) => T): T {
  const at: number[] = []
  try {
    for (const part of parts) {
      const place = wasm.tinyasr_alloc(part.length)
      if (!place) throw new Error('No memory left for speech recognition.')
      at.push(place)
      new Uint8Array(wasm.memory.buffer).set(part, place)
    }
    return use(at)
  } finally {
    at.forEach((place, i) => wasm.tinyasr_dealloc(place, parts[i]!.length))
  }
}
