import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import { expect, it } from 'vitest'
import type { HiveBridge } from '../src/shared/contract/ipc'
import type { Project, TerminalInfo, TerminalSnapshot } from '../src/shared/contract/models'

/**
 * HIVE_APP is an installed copy or an AppImage, which this test replaces. HIVE_NEXT is a folder with
 * the packages of version 9.9.9, as a release has them.
 */
const installed = process.env['HIVE_APP']
const next = process.env['HIVE_NEXT']
const windows = process.platform === 'win32'
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

it.runIf(installed && next)('updates itself with one press, and keeps the terminals', async () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-update-')))
  const home = join(root, 'home')
  const data = join(root, 'data')
  mkdirSync(home)
  const server = createServer((request, response) => {
    const file = join(next!, decodeURIComponent(new URL(request.url!, 'http://x').pathname))
    if (!existsSync(file) || !statSync(file).isFile()) return void response.writeHead(404).end()
    const range = /bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '')
    const size = statSync(file).size
    if (!range) return void createReadStream(file).pipe(response.writeHead(200, { 'content-length': size }))
    const [start, end] = [Number(range[1]), Number(range[2])]
    createReadStream(file, { start, end }).pipe(response.writeHead(206, { 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}` }))
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const feed = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const path = resolve(installed!)

  let app!: ElectronApplication
  let page!: Page
  const launch = async () => {
    app = await _electron.launch({
      executablePath: path, args: [`--user-data-dir=${data}`],
      env: { ...(process.env as Record<string, string>), HOME: home, USERPROFILE: home, SHELL: '/bin/bash', HIVE_UPDATE_URL: feed }
    })
    page = await app.firstWindow()
    await page.locator('.side-nav').waitFor()
    // It covers the window the first time.
    const greeting = page.locator('.greeting button')
    if (await greeting.count()) await greeting.click()
  }
  const call = async <T>(namespace: string, method: string, ...args: unknown[]): Promise<T> => {
    const result = await page.evaluate(([n, m, a]) => (window as unknown as { hiveBridge: HiveBridge }).hiveBridge.call(n, m, a), [namespace, method, args] as const)
    if (!result.ok) throw new Error(`${namespace}.${method}: ${result.message}`)
    return result.value as T
  }

  await launch()
  expect((await call<{ appVersion: string }>('system', 'info')).appVersion).not.toBe('9.9.9')
  const project = await call<Project>('projects', 'add', home)
  const { id } = await call<TerminalInfo>('terminals', 'create', { worktreeId: project.worktrees[0]!.id, agentId: null, cols: 80, rows: 24, command: 'echo "kept-$(echo 42)"' })
  const screen = async () => (await call<TerminalSnapshot>('terminals', 'attach', id)).data
  await expect.poll(screen, { timeout: 30_000 }).toContain('kept-42')
  if (windows) await wait(4_000)

  const ended = new Promise((done) => app.process().once('exit', done))
  await page.getByRole('button', { name: 'Update', exact: true }).click({ timeout: 30_000 })
  await ended

  // The new one opens by itself.
  if (windows) {
    const asar = join(dirname(path), 'resources', 'app.asar')
    await expect.poll(() => existsSync(asar) && /"version":\s*"9\.9\.9"/.test(readFileSync(asar, 'latin1')), { timeout: 120_000, interval: 1_000 }).toBe(true)
    await expect.poll(() => execFileSync('tasklist', ['/FI', 'IMAGENAME eq Hive.exe'], { encoding: 'utf8' }), { timeout: 60_000, interval: 1_000 }).toContain('Hive.exe')
    await wait(5_000)
    execFileSync('taskkill', ['/F', '/IM', 'Hive.exe'])
  } else {
    const running = () => execFileSync('bash', ['-c', `pgrep -f -- '--user-data-dir=${data}( |$)' || true`], { encoding: 'utf8' }).trim()
    await expect.poll(running, { timeout: 30_000 }).not.toBe('')
    await wait(3_000)
    execFileSync('bash', ['-c', `pkill -TERM -f -- '--user-data-dir=${data}( |$)' || true`])
    await expect.poll(running, { timeout: 15_000 }).toBe('')
  }
  await wait(1_000)

  await launch()
  expect((await call<{ appVersion: string }>('system', 'info')).appVersion).toBe('9.9.9')
  expect((await call<TerminalInfo[]>('terminals', 'list')).map((t) => t.id)).toEqual([id])
  expect(await screen()).toContain('kept-42')
  expect(await call<{ phase: string }>('updates', 'get')).toMatchObject({ phase: 'none', supported: true })
  await call('terminals', 'close', id)
  const closed = new Promise((done) => app.process().once('exit', done))
  await app.evaluate(({ app }) => app.quit()).catch(() => {})
  await closed
  server.close()
  if (windows) execFileSync('taskkill', ['/F', '/IM', 'Hive.exe', '/T'], { stdio: 'ignore' })
  await wait(1_000)
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}, 300_000)
