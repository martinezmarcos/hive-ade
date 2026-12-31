import { createHash, randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { HiveError, VOICE_MAX_SECONDS, VOICE_RATE, type HiveApi, type Settings, type VoiceState } from '@shared/contract'
import type { Emit } from '../events'
import { ENGINE, filesFor, MODEL_OF, SPEECH, type VoiceFile } from './files'
import type { WorkerFiles, WorkerReply, WorkerRequest } from './worker'

/** The model takes some 150 MB of memory, so it leaves when nobody dictates. */
const IDLE_MS = 5 * 60_000
/** Without a byte for this long, the download is dead. */
const STALLED_MS = 30_000

/** What Hive uses of a worker thread. */
export type VoiceWorker = {
  postMessage(request: WorkerRequest): void
  on(event: 'message', listener: (reply: WorkerReply) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'exit', listener: () => void): unknown
  terminate(): unknown
}
type Deps = {
  dir: string
  emit: Emit
  settings: () => Settings
  startWorker: (files: WorkerFiles) => VoiceWorker
  fetch?: typeof fetch
  files?: typeof filesFor
}
type Pending = { resolve: (text: string) => void; reject: (error: Error) => void }
type Running = { worker: VoiceWorker; model: string; pending: Map<number, Pending> }

export class Voice {
  private downloading: { model: string; percent: number } | null = null
  private running: Running | null = null
  private dictation: { id: string; running: Running; heard: number; begin?: NonNullable<WorkerRequest['begin']> } | null = null
  private idle: NodeJS.Timeout | null = null
  private nextId = 1
  private told = ''
  private readonly stop = new AbortController()

  constructor(private readonly deps: Deps) {}

  /** The language in settings may be another one now. */
  update(): void {
    const state = this.state()
    const text = JSON.stringify(state)
    if (text === this.told) return
    this.told = text
    this.deps.emit('voice.changed', state)
  }

  dispose(): void {
    this.stop.abort()
    this.end()
  }

  private get language() {
    return this.deps.settings().voice.language
  }

  private path(file: VoiceFile): string {
    return join(this.deps.dir, file.name)
  }

  /** Its hash was right before it got its name, so the size is enough here. */
  private missing(): VoiceFile[] {
    return (this.deps.files ?? filesFor)(this.language).filter((f) => statSync(this.path(f), { throwIfNoEntry: false })?.size !== f.bytes)
  }

  private state(): VoiceState {
    const missing = this.missing()
    const bytes = missing.reduce((sum, f) => sum + f.bytes, 0)
    if (this.downloading?.model === MODEL_OF[this.language].name) return { phase: 'downloading', percent: this.downloading.percent, bytes }
    return { phase: missing.length ? 'missing' : 'ready', percent: null, bytes }
  }

  private async fetchFile(file: VoiceFile, onBytes: (count: number) => void): Promise<void> {
    const stalled = new AbortController()
    let timer = setTimeout(() => stalled.abort(), STALLED_MS)
    const part = `${this.path(file)}.part`
    try {
      const response = await (this.deps.fetch ?? fetch)(file.url, { signal: AbortSignal.any([stalled.signal, this.stop.signal]) })
      if (!response.ok || !response.body) throw new Error(`${file.name}: HTTP ${response.status}`)
      const hash = createHash('sha256')
      let size = 0
      const out = await open(part, 'w')
      try {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          clearTimeout(timer)
          timer = setTimeout(() => stalled.abort(), STALLED_MS)
          size += chunk.length
          if (size > file.bytes) break
          hash.update(chunk)
          await out.writeFile(chunk)
          onBytes(chunk.length)
        }
      } finally {
        await out.close()
      }
      if (size !== file.bytes || hash.digest('hex') !== file.sha256) throw new Error(`${file.name}: not the expected file`)
      await rename(part, this.path(file))
    } finally {
      clearTimeout(timer)
      await rm(part, { force: true })
    }
  }

  private end(error = new HiveError('internal', 'Speech recognition was stopped.')): void {
    if (this.idle) clearTimeout(this.idle)
    const { running } = this
    this.running = null
    this.dictation = null
    if (!running) return
    for (const { reject } of running.pending.values()) reject(error)
    running.pending.clear()
    void running.worker.terminate()
  }

  private start(model: VoiceFile): Running {
    if (this.running?.model === model.name) return this.running
    this.end()
    const worker = this.deps.startWorker({ engine: this.path(ENGINE), speech: this.path(SPEECH), model: this.path(model) })
    const running: Running = { worker, model: model.name, pending: new Map() }
    const failed = (reason: unknown) => {
      if (this.running !== running) return
      console.error('[hive] speech recognition ended', reason)
      this.end(new HiveError('internal', 'Speech recognition failed. Try again.'))
    }
    worker.on('message', (reply) => {
      const waiting = running.pending.get(reply.id)
      running.pending.delete(reply.id)
      if ('text' in reply) waiting?.resolve(reply.text)
      else {
        console.error('[hive] could not recognize speech', reply.error)
        waiting?.reject(new HiveError('internal', 'Speech recognition failed. If it happens again, remove its files in Settings and download them again.'))
        // It may have failed to load, and would then fail forever.
        if (this.running === running && !running.pending.size) this.end()
      }
    })
    worker.on('error', failed)
    worker.on('exit', () => failed('exit'))
    return (this.running = running)
  }

  readonly api: HiveApi['voice'] = {
    get: async () => this.state(),
    download: async () => {
      if (this.downloading) throw new HiveError('conflict', 'A download is already on its way.')
      const missing = this.missing()
      const total = missing.reduce((sum, f) => sum + f.bytes, 0)
      let got = 0
      this.downloading = { model: MODEL_OF[this.language].name, percent: 0 }
      this.update()
      try {
        await mkdir(this.deps.dir, { recursive: true })
        for (const file of missing)
          await this.fetchFile(file, (count) => {
            got += count
            this.downloading!.percent = Math.min(99, Math.floor((got / total) * 100))
            this.update()
          })
      } catch (error) {
        console.warn('[hive] could not download speech recognition', error)
        throw new HiveError('network', 'Speech recognition could not be downloaded. Try again.')
      } finally {
        this.downloading = null
        this.update()
      }
    },
    remove: async () => {
      if (this.downloading) throw new HiveError('conflict', 'Wait until the download ends.')
      this.end()
      await rm(this.deps.dir, { recursive: true, force: true })
      this.update()
    },
    start: async () => {
      if (this.missing().length) throw new HiveError('not-installed', 'Speech recognition is not downloaded for this language.')
      const { language, vocabulary } = this.deps.settings().voice
      const running = this.start(MODEL_OF[language])
      const id = randomUUID()
      this.dictation = { id, running, heard: 0, begin: { language, vocabulary: language === 'en' ? vocabulary.trim() : '' } }
      this.leaveLater()
      return id
    },
    hear: async (id, audio, last) => {
      const { dictation } = this
      if (dictation?.id !== id) throw new HiveError('not-found', 'That dictation has ended.')
      if (!(audio instanceof Float32Array) || (dictation.heard += audio.length) > VOICE_RATE * (VOICE_MAX_SECONDS + 5)) throw new HiveError('invalid', 'That recording cannot be used.')
      const { running, begin } = dictation
      delete dictation.begin
      if (last) this.dictation = null
      this.leaveLater()
      const request = this.nextId++
      return new Promise<string>((resolve, reject) => {
        running.pending.set(request, { resolve, reject })
        running.worker.postMessage({ id: request, ...(begin ? { begin } : {}), audio, last: last === true })
      })
    },
    // Its thread forgets it when the next one begins.
    cancel: async (id) => {
      if (this.dictation?.id === id) this.dictation = null
    }
  }

  private leaveLater(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => this.end(), IDLE_MS)
    this.idle.unref()
  }
}
