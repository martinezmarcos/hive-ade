import { expect, it } from 'vitest'
import { createFakeApi } from '.'

it('streams what is typed after the snapshot', async () => {
  const api = createFakeApi({ delayMs: 0 })
  const terminal = await api.terminals.create({ worktreeId: 'w-api-main', cols: 100, rows: 30, agentId: null })
  const snapshot = await api.terminals.attach(terminal.id)
  const events: { data: string; seq: number }[] = []
  const off = api.on('terminal.data', (event) => events.push(event))
  await api.terminals.write(terminal.id, 'ls\r')
  off()
  await api.terminals.write(terminal.id, 'x')
  expect(events.map((e) => e.data).join('')).toContain('fake shell: ls')
  expect(events[0]!.seq).toBe(snapshot.seq + 1)
})
it('moves changes through stage and commit, and updates the project badge', async () => {
  const api = createFakeApi({ delayMs: 0 })
  await api.git.stage('w-shop-main', ['src/app.ts'])
  expect((await api.git.status('w-shop-main')).staged).toHaveLength(2)
  const commit = await api.git.commit('w-shop-main', 'Ship it', { amend: false })
  expect((await api.git.log('w-shop-main', { limit: 1, skip: 0 }))[0]).toEqual(commit)
  expect((await api.projects.list())[0]!.worktrees[0]!.changes!.files).toBe(2)
})
it('detects a stale write', async () => {
  const api = createFakeApi({ delayMs: 0 })
  await api.files.write('w-shop-main', 'README.md', 'one', '0')
  await expect(api.files.write('w-shop-main', 'README.md', 'two', '0')).rejects.toMatchObject({ code: 'conflict' })
})
it('picks an element, ends without one when cancelled, and refuses a busy agent', async () => {
  const api = createFakeApi({ delayMs: 0 })
  const pick = (await api.browser.pick(1))!
  expect(pick.thumbnail).toMatch(/^data:image/)
  const slow = createFakeApi({ delayMs: 5 })
  const waiting = slow.browser.pick(1)
  await slow.browser.cancelPick(1)
  expect(await waiting).toBeNull()
  const { terminalId, submitted } = await api.browser.send('w-shop-main', { agentId: 'claude' }, 'Bigger', pick.element)
  expect(submitted).toBe(true)
  await expect(api.browser.send('w-shop-main', { terminalId }, 'Bigger', pick.element)).rejects.toMatchObject({ code: 'conflict' })
})
