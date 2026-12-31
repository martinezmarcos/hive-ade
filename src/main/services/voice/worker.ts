import { readFile } from 'node:fs/promises'
import { parentPort, workerData } from 'node:worker_threads'
import { gunzipSync } from 'node:zlib'
import { Engine, type Listener } from './engine'

/** A thread of its own: recognizing speech takes a good part of a core, and main has terminals to serve. */
export type WorkerFiles = { engine: string; speech: string; model: string }
/** `begin` starts a new dictation and forgets the one before. `last` ends it. */
export type WorkerRequest = { id: number; begin?: { language: string; vocabulary: string }; audio: Float32Array; last: boolean }
export type WorkerReply = { id: number; text: string } | { id: number; error: string }

const { engine, speech, model } = workerData as WorkerFiles
const unpacked = async (path: string) => gunzipSync(await readFile(path))
const ready = (async () => Engine.load(new Uint8Array(await readFile(engine)), await unpacked(speech), await unpacked(model)))()
// Each request reports it. Without this, a failure before the first one would end the thread.
ready.catch(() => {})

let listener: Listener | null = null
function close() {
  listener?.close()
  listener = null
}
function answer(loaded: Engine, { begin, audio, last }: WorkerRequest): string {
  if (begin) {
    close()
    listener = loaded.listen(begin.language, begin.vocabulary)
  }
  if (!listener) throw new Error('Nobody is dictating.')
  const text = listener.hear(audio)
  if (!last) return text
  const all = listener.finish()
  close()
  return all
}

parentPort!.on('message', (request: WorkerRequest) => {
  const { id } = request
  void ready.then((loaded) => answer(loaded, request)).then(
    (text) => parentPort!.postMessage({ id, text } satisfies WorkerReply),
    (error: unknown) => parentPort!.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies WorkerReply)
  )
})
