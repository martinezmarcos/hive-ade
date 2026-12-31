import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  hear: [] as { last: boolean; reply: (text: string) => void }[],
  terminal: { text: '' },
  audio: (_samples: Float32Array) => {},
  release: vi.fn(), cancel: vi.fn(async () => {}), report: vi.fn()
}))
vi.mock('../api', () => ({
  hive: {
    on: () => () => {},
    voice: {
      get: async () => ({ phase: 'ready', percent: null, bytes: 0 }), start: async () => 'd', cancel: mocks.cancel,
      hear: (_id: string, _audio: Float32Array, last: boolean) => new Promise<string>((reply) => mocks.hear.push({ last, reply }))
    },
    terminals: {
      // What a line editor does with the keys.
      write: async (_id: string, keys: string) => {
        for (const key of keys) mocks.terminal.text = key === '\x7f' ? [...mocks.terminal.text].slice(0, -1).join('') : mocks.terminal.text + key
      }
    }
  }
}))
vi.mock('../terminal/session', () => ({ typed: new Set() }))
vi.mock('./data', () => ({ report: mocks.report, run: (task: Promise<unknown>) => void task.catch(mocks.report), settingsWrites: { flush: async () => {} } }))
vi.mock('./microphone', () => ({
  record: async (onAudio: (samples: Float32Array) => void) => {
    mocks.audio = onAudio
    return mocks.release
  }
}))
import { typed } from '../terminal/session'
import { cancelDictation, connectVoice, correction, toggleDictation, useVoice } from './voice'

const phase = () => useVoice.getState().phase
async function listen() {
  toggleDictation('t')
  await vi.waitFor(() => expect(phase()).toBe('listening'))
}
async function say(text: string) {
  const at = mocks.hear.length
  mocks.audio(new Float32Array(4))
  await vi.waitFor(() => expect(mocks.hear.length).toBe(at + 1))
  mocks.hear[at]!.reply(text)
  await new Promise((resolve) => setTimeout(resolve))
}
beforeEach(() => {
  cancelDictation()
  mocks.hear.length = 0
  mocks.terminal.text = '> '
  vi.clearAllMocks()
})

it('only takes back what changed', () => {
  expect(correction('', 'Run')).toBe('Run')
  expect(correction('Run the', 'Run the tests')).toBe(' tests')
  expect(correction('función él', 'función es')).toBe('\x7f\x7fes')
  expect(correction('a 👍b', 'a c')).toBe('\x7f\x7fc')
})

it('writes while the user speaks, corrects it, and never presses Enter', async () => {
  await listen()
  await say('Run the text')
  expect(mocks.terminal.text).toBe('> Run the text')
  await say('Run the tests and')
  expect(mocks.terminal.text).toBe('> Run the tests and')
  toggleDictation(null)
  await vi.waitFor(() => expect(mocks.hear.at(-1)?.last).toBe(true))
  expect(mocks.release).toHaveBeenCalled()
  mocks.hear.at(-1)!.reply('Run the tests and stop.')
  await vi.waitFor(() => expect(phase()).toBe('idle'))
  expect(mocks.terminal.text).toBe('> Run the tests and stop. ')
})

it('takes back all of it with Escape, also what was still on its way', async () => {
  await listen()
  await say('Delete everything')
  mocks.audio(new Float32Array(4))
  expect(cancelDictation()).toBe(true)
  mocks.hear.at(-1)!.reply('Delete everything now')
  await new Promise((resolve) => setTimeout(resolve))
  expect(mocks.terminal.text).toBe('> ')
  expect(phase()).toBe('idle')
  expect(mocks.cancel).toHaveBeenCalledWith('d')
})

it('ends and leaves the text alone once the user types there', async () => {
  const off = connectVoice()
  await listen()
  await say('Run the text')
  for (const tell of typed) tell('another terminal')
  expect(phase()).toBe('listening')
  mocks.audio(new Float32Array(4))
  for (const tell of typed) tell('t')
  mocks.terminal.text += '!'
  mocks.hear.at(-1)!.reply('Run the tests')
  await new Promise((resolve) => setTimeout(resolve))
  expect(mocks.terminal.text).toBe('> Run the text!')
  expect(phase()).toBe('idle')
  expect(mocks.release).toHaveBeenCalled()
  off()
})
