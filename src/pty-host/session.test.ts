import { afterEach, expect, it } from 'vitest'
import type { HostEvent } from './protocol'
import { Session } from './session'

let session: Session | null = null
afterEach(() => session?.write('\x03'))

/** Asks where the cursor is when told to, and prints what it hears. */
const ASKS = `stty -echo -icanon; echo ready; read go; printf 'ab\\033[6n'; IFS= read -r -d R -t 3 heard; printf '<%s>' "\${heard#?}"; sleep 5`

function start() {
  const events: HostEvent[] = []
  session = new Session({ id: 't', file: 'bash', args: ['--norc', '-c', ASKS], cwd: '/', cols: 80, rows: 24, scrollback: 100, env: { PATH: process.env['PATH'] ?? '' } }, (event) => events.push(event))
  return { session, sent: () => events.flatMap((e) => (e.event === 'data' ? [e.data] : [])).join('') }
}
const until = async (test: () => unknown) => {
  const end = Date.now() + 4000
  while (!test()) {
    if (Date.now() > end) throw new Error('Too late.')
    await new Promise((resolve) => setImmediate(resolve))
  }
}
const screen = async (of: Session) => (await of.snapshot()).replace(/\r?\n/g, ' ')

it.skipIf(process.platform === 'win32')('answers what a program asked just before a window attached', async () => {
  const { session, sent } = start()
  for (let i = 0; i < 400 && !(await screen(session)).includes('ready'); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  session.write('\r')
  // The question is here and waits to be merged with more. From now on the window gets it only as part of the snapshot.
  await until(() => (session as unknown as { batch: string }).batch.includes('[6n'))
  await session.attach()
  await until(() => sent().includes('>'))
  expect(sent()).toContain('<[2;3>')
})
it.skipIf(process.platform === 'win32')('leaves to the window what a program asks while it is attached', async () => {
  const { session, sent } = start()
  await session.attach()
  await until(() => sent().includes('ready'))
  session.write('\r')
  await until(() => sent().includes('[6n'))
  await new Promise((resolve) => setTimeout(resolve, 100))
  session.write('\x1b[9;9R')
  await until(() => sent().includes('>'))
  expect(sent()).toContain('<[9;9>')
})
// The console waits three seconds for this before it starts the program. A window can be late, or not answer.
it.runIf(process.platform === 'win32')('tells the Windows console what it is without the window', async () => {
  const events: HostEvent[] = []
  const started = Date.now()
  const session = new Session({ id: 't', file: process.execPath, args: ['-e', "console.log('began')"], cwd: process.cwd(), cols: 80, rows: 24, scrollback: 100, env: process.env as Record<string, string> }, (event) => events.push(event))
  await session.attach()
  const sent = () => events.flatMap((e) => (e.event === 'data' ? [e.data] : [])).join('')
  await until(() => sent().includes('began'))
  expect(Date.now() - started).toBeLessThan(2_500)
  expect(sent()).not.toContain('\x1b[c')
})
it.runIf(process.platform === 'win32')('keeps the old text above what a restored Windows terminal prints', async () => {
  const session = new Session({ id: 't', file: process.execPath, args: ['-e', "console.log('began'); setTimeout(() => {}, 3000)"], cwd: process.cwd(), cols: 80, rows: 24, scrollback: 100, screen: 'old one\r\nold two', env: process.env as Record<string, string> }, () => {})
  let text = ''
  for (let i = 0; i < 300 && !text.includes('began'); i++) {
    text = await screen(session)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  expect(text).toMatch(/old one.*old two.*began/)
})
// The order is what keeps the text. The program is a shell of Linux, and only what the console would say matters.
it.skipIf(process.platform === 'win32')('answers the Windows console in the order it asks', async () => {
  const { session } = start()
  const heard: string[] = []
  Object.assign(session, { write: (data: string) => heard.push(data) })
  const console = session as unknown as { answerConsole(output: string): void }
  console.answerConsole('ab\x1b[6n\x1b[')
  console.answerConsole('ccd\x1b[c')
  await until(() => heard.length === 3)
  expect(heard).toEqual([expect.stringMatching(/^\x1b\[\d+;\d+R$/), '\x1b[?1;2c', '\x1b[?1;2c'])
  Reflect.deleteProperty(session, 'write')
})
