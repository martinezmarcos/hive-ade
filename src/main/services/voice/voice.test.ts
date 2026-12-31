import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { applySettingsPatch, DEFAULT_SETTINGS, type VoiceLanguage, type VoiceState } from '@shared/contract'
import { Transcript } from './engine'
import { MODEL_OF, type VoiceFile } from './files'
import { Voice, type VoiceWorker } from './voice'
import type { WorkerReply, WorkerRequest } from './worker'

const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

const content = (name: string) => `the bytes of ${name}`
const small = (name: string): VoiceFile => ({
  name, url: `https://example.com/${name}`, bytes: content(name).length, sha256: createHash('sha256').update(content(name)).digest('hex')
})

function start(answer: (url: string) => Response = (url) => new Response(content(url.split('/').at(-1)!))) {
  const root = mkdtempSync(join(tmpdir(), 'hive-voice-'))
  dirs.push(root)
  const dir = join(root, 'voice')
  let settings = DEFAULT_SETTINGS
  const states: VoiceState[] = []
  const workers: { requests: WorkerRequest[]; reply: (reply: WorkerReply) => void; crash: () => void; terminate: ReturnType<typeof vi.fn> }[] = []
  const get = vi.fn(async (url: unknown) => answer(String(url)))
  const voice = new Voice({
    dir, settings: () => settings, emit: (_event, state) => void states.push(state as VoiceState), fetch: get as unknown as typeof fetch,
    files: (language) => ['engine', 'speech', MODEL_OF[language].name].map(small),
    startWorker: () => {
      const on = new Map<string, (value: never) => void>()
      const worker = {
        requests: [] as WorkerRequest[], terminate: vi.fn(),
        reply: (reply: WorkerReply) => on.get('message')!(reply as never), crash: () => on.get('error')!(new Error('crash') as never)
      }
      workers.push(worker)
      return { postMessage: (r: WorkerRequest) => void worker.requests.push(r), on: (e: string, l: (value: never) => void) => on.set(e, l), terminate: worker.terminate } as VoiceWorker
    }
  })
  const speak = (language: VoiceLanguage, vocabulary = '') => {
    settings = applySettingsPatch(settings, { voice: { language, vocabulary } })
    voice.update()
  }
  return { voice, api: voice.api, dir, states, workers, get, speak }
}
const sound = new Float32Array(16)

it('downloads what a language needs, and only what is missing for the next one', async () => {
  const { api, states, get, speak, dir } = start()
  expect((await api.get()).phase).toBe('missing')
  await api.download()
  expect(await api.get()).toEqual({ phase: 'ready', percent: null, bytes: 0 })
  expect(states[0]).toMatchObject({ phase: 'downloading', percent: 0 })
  expect(get).toHaveBeenCalledTimes(3)
  speak('es')
  expect(states.at(-1)?.phase).toBe('missing')
  await api.download()
  expect(get).toHaveBeenCalledTimes(4)
  // Both languages are in the same file.
  speak('pt')
  expect((await api.get()).phase).toBe('ready')
  await api.remove()
  expect(existsSync(dir)).toBe(false)
  expect(states.at(-1)?.phase).toBe('missing')
})

it('keeps nothing of a download that is not the expected file, and can try again', async () => {
  let bad = true
  const { api, dir } = start((url) => new Response(bad ? content(url.split('/').at(-1)!).replace('the', 'THE') : content(url.split('/').at(-1)!)))
  await expect(api.download()).rejects.toMatchObject({ code: 'network' })
  expect(readdirSync(dir)).toEqual([])
  expect((await api.get()).phase).toBe('missing')
  bad = false
  await api.download()
  expect((await api.get()).phase).toBe('ready')
})

const words = (text: string) => text.split(' ').map((word) => ({ text: word }))

it('listens in the language and with the vocabulary of settings, one dictation at a time', async () => {
  const { api, workers, speak } = start()
  await expect(api.start()).rejects.toMatchObject({ code: 'not-installed' })
  speak('en', ' worktree ')
  await api.download()
  const id = await api.start()
  await expect(api.hear(id, [1, 2] as never, false)).rejects.toMatchObject({ code: 'invalid' })
  const first = api.hear(id, sound, false)
  const last = api.hear(id, sound, true)
  const [a, b] = workers[0]!.requests
  // Only the first piece begins it: another beginning would forget what was said.
  expect(a).toMatchObject({ begin: { language: 'en', vocabulary: 'worktree' }, last: false })
  expect(b).toMatchObject({ last: true })
  expect(b).not.toHaveProperty('begin')
  workers[0]!.reply({ id: a!.id, text: 'one' })
  workers[0]!.reply({ id: b!.id, text: 'one two' })
  expect(await Promise.all([first, last])).toEqual(['one', 'one two'])
  await expect(api.hear(id, sound, false)).rejects.toMatchObject({ code: 'not-found' })

  // Another language needs another model, and has no use for the vocabulary.
  speak('es', 'worktree')
  await api.download()
  const spanish = await api.start()
  expect(workers[0]!.terminate).toHaveBeenCalledOnce()
  void api.hear(spanish, sound, false).catch(() => {})
  expect(workers[1]!.requests[0]).toMatchObject({ begin: { language: 'es', vocabulary: '' } })
  const next = await api.start()
  await expect(api.hear(spanish, sound, false)).rejects.toMatchObject({ code: 'not-found' })
  await api.cancel(next)
  await expect(api.hear(next, sound, false)).rejects.toMatchObject({ code: 'not-found' })
})

it('starts again after its thread fails, and lets go of it when nobody dictates', async () => {
  const { api, workers, voice } = start()
  await api.download()
  const lost = api.hear(await api.start(), sound, false)
  workers[0]!.crash()
  await expect(lost).rejects.toMatchObject({ code: 'internal' })
  vi.useFakeTimers()
  try {
    const next = api.hear(await api.start(), sound, true)
    workers[1]!.reply({ id: workers[1]!.requests[0]!.id, text: 'ok' })
    expect(await next).toBe('ok')
    expect(workers[1]!.terminate).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10 * 60_000)
    expect(workers[1]!.terminate).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
    voice.dispose()
  }
})

it('puts together sentences that are done and the one that may still change', () => {
  const said = new Transcript()
  expect(said.take([{ type: 'partial', open: words('Run the'), tail: words('text') }])).toBe('Run the text')
  expect(said.take([{ type: 'commit', words: words('Run the tests.') }, { type: 'partial', open: words('Then'), tail: [] }])).toBe('Run the tests. Then')
  // Nothing new says nothing about what was there.
  expect(said.take([])).toBe('Run the tests. Then')
  expect(said.take([{ type: 'commit', words: words('Then stop...') }])).toBe('Run the tests. Then stop')
})

it('keeps a sentence that the last look at it lost, and not a noise', () => {
  const said = new Transcript()
  said.take([{ type: 'partial', open: words('delete the old branch'), tail: [] }])
  expect(said.take([{ type: 'commit', words: [] }])).toBe('delete the old branch')
  said.take([{ type: 'partial', open: words('uh'), tail: [] }])
  expect(said.take([{ type: 'partial', open: [], tail: [] }])).toBe('delete the old branch')
})

it('never gives a terminal something that acts on its own', () => {
  expect(new Transcript().take([{ type: 'commit', words: [{ text: 'run\r\n' }, { text: '\x1b[A' }, { text: 'stop\x03' }] }])).toBe('run [A stop')
})
