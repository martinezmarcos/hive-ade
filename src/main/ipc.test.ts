import { expect, it, vi } from 'vitest'
import { createFakeApi } from '@shared/fake'
import { METHODS } from '@shared/contract/ipc'
import { connectWindow, dispatch } from './ipc'

const api = createFakeApi({ delayMs: 0 })

it('has a fake for every method in the table', () => {
  for (const [namespace, methods] of Object.entries(METHODS)) {
    expect(Object.keys((api as never)[namespace]).sort()).toEqual(Object.keys(methods).sort())
  }
})
it('rejects anything outside the table', async () => {
  for (const [namespace, method] of [['projects', 'constructor'], ['__proto__', 'toString'], ['on', 'call'], [null, 1]]) {
    expect(await dispatch(api, namespace, method, [])).toMatchObject({ ok: false, code: 'invalid' })
  }
})
it('keeps error codes and hides unexpected errors', async () => {
  expect(await dispatch(api, 'worktrees', 'remove', ['w-shop-checkout', { force: false }])).toMatchObject({ ok: false, code: 'dirty' })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const broken = { ...api, projects: { ...api.projects, list: async () => Promise.reject(new Error('/secret/path')) } }
  const result = await dispatch(broken, 'projects', 'list', [])
  expect(result).toMatchObject({ ok: false, code: 'internal' })
  expect(JSON.stringify(result)).not.toContain('secret')
  log.mockRestore()
})
it('answers the page of the window and nobody else, such as a web page inside it', async () => {
  let handler!: (event: unknown, ...args: unknown[]) => Promise<unknown>
  const mainFrame = {}
  const webContents = { mainFrame, send: vi.fn() }
  const disconnect = connectWindow({ handle: (_: string, h: typeof handler) => { handler = h }, removeHandler: vi.fn() } as never, { webContents, isDestroyed: () => false } as never, api)
  const ask = (sender: unknown, senderFrame: unknown) => handler({ sender, senderFrame }, 'projects', 'list', [])
  expect(await ask(webContents, mainFrame)).toMatchObject({ ok: true })
  const webview = { mainFrame: {} }
  expect(await ask(webview, webview.mainFrame)).toMatchObject({ ok: false, code: 'invalid' })
  expect(await ask(webContents, {})).toMatchObject({ ok: false, code: 'invalid' })
  disconnect()
})
