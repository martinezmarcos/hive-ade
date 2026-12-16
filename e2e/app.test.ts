import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { socketPath } from '../src/main/services/host-client'
import type { HiveBridge } from '../src/shared/contract/ipc'
import type { Project, TerminalInfo, TerminalSnapshot } from '../src/shared/contract/models'

/** HIVE_APP tests a packaged app. Without it, the last build runs on the Electron of node_modules. */
const packaged = process.env['HIVE_APP']
const root = mkdtempSync(join(tmpdir(), 'hive-e2e-'))
const home = join(root, 'home')
const repo = join(root, 'demo')

let app: ElectronApplication
let page: Page
const problems: string[] = []

async function launch(): Promise<void> {
  const data = `--user-data-dir=${join(root, 'data')}`
  app = await _electron.launch({
    ...(packaged ? { executablePath: resolve(packaged), args: [data] } : { args: [resolve('.'), data] }),
    // An empty home keeps the user's shell files, logins and projects out of it.
    env: { ...(process.env as Record<string, string>), HOME: home, SHELL: '/bin/bash', ELECTRON_RENDERER_URL: '' }
  })
  page = await app.firstWindow()
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
  await page.locator('.wordmark').first().waitFor()
}

async function call<T>(namespace: string, method: string, ...args: unknown[]): Promise<T> {
  const result = await page.evaluate(
    ([n, m, a]) => (window as unknown as { hiveBridge: HiveBridge }).hiveBridge.call(n, m, a),
    [namespace, method, args] as const
  )
  if (!result.ok) throw new Error(`${namespace}.${method}: ${result.message}`)
  return result.value as T
}

const terminals = () => call<TerminalInfo[]>('terminals', 'list')

beforeAll(async () => {
  mkdirSync(home)
  mkdirSync(repo)
  writeFileSync(join(repo, 'notes.txt'), 'one\n')
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Hive', '-c', 'user.email=hive@example.com', ...args], { cwd: repo })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-q', '-m', 'First')
  await launch()
})

afterAll(async () => {
  // Closing every terminal lets the PTY host leave by itself.
  for (const { id } of await terminals().catch(() => [])) await call('terminals', 'close', id)
  await app?.close()
  rmSync(root, { recursive: true, force: true })
})

it('opens a project and sees its changes', async () => {
  const project = await call<Project>('projects', 'add', repo)
  expect(project.worktrees[0]?.branch).toBe('main')
  writeFileSync(join(repo, 'notes.txt'), 'two\n')
  const status = await call<{ unstaged: { path: string }[] }>('git', 'status', project.worktrees[0]!.id)
  expect(status.unstaged.map((f) => f.path)).toEqual(['notes.txt'])
  await page.getByText('demo', { exact: true }).first().waitFor()
})

it('types into a shell that has a clean environment', async () => {
  await page.getByText('demo', { exact: true }).last().click()
  await page.keyboard.press('Control+t')
  await expect.poll(async () => (await terminals()).length).toBe(1)
  await page.locator('.xterm').waitFor()
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('env > "$HOME/env"; echo ready-$((40+2))\n')
  const id = (await terminals())[0]!.id
  await expect.poll(async () => (await call<TerminalSnapshot>('terminals', 'attach', id)).data, { timeout: 15_000 }).toContain('ready-42')
  const names = readFileSync(join(home, 'env'), 'utf8').split('\n').map((line) => line.split('=')[0]!)
  expect(names.filter((name) => /^(ELECTRON_|CHROME_DESKTOP$|ORIGINAL_XDG_|NODE_ENV$)/.test(name))).toEqual([])
})

it('gives the focus back to the terminal after the palette', async () => {
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Control+k')
  await page.locator('dialog.palette').waitFor()
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe('xterm-helper-textarea')
})

it('goes from settings back to the terminal with Escape', async () => {
  const settings = page.locator('main.settings')
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Control+Comma')
  await settings.waitFor()

  // What is open or typed inside settings takes the first Escape.
  await settings.locator('button.choice').first().click()
  await page.getByRole('listbox').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('listbox').waitFor({ state: 'detached' })
  expect(await settings.count()).toBe(1)
  const search = settings.getByRole('searchbox')
  await search.fill('font')
  await page.keyboard.press('Escape')
  await expect.poll(() => search.inputValue()).toBe('')
  expect(await settings.count()).toBe(1)

  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
  await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe('xterm-helper-textarea')
})

it('keeps terminals and settings when the app closes and opens again', async () => {
  const [before] = await terminals()
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('KEPT=still-here\n')
  await call('settings', 'update', { terminal: { fontSize: 17 } })
  await app.close()
  await launch()
  expect((await terminals()).map((t) => t.id)).toEqual([before!.id])
  expect((await call<{ terminal: { fontSize: number } }>('settings', 'get')).terminal.fontSize).toBe(17)
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('echo "<$KEPT>"\n')
  await expect.poll(async () => (await call<TerminalSnapshot>('terminals', 'attach', before!.id)).data, { timeout: 15_000 }).toContain('<still-here>')
})

it('reopens a closed tab with its process and its screen', async () => {
  const [before] = await terminals()
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Control+w')
  await page.getByRole('button', { name: 'Close', exact: true }).last().click()
  await expect.poll(async () => (await terminals()).length).toBe(0)
  await page.locator('.xterm').waitFor({ state: 'detached' })
  await page.keyboard.press('Control+Shift+t')
  await expect.poll(async () => (await terminals()).map((t) => t.id)).toEqual([before!.id])
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('echo "[$KEPT]"\n')
  const screen = async () => (await call<TerminalSnapshot>('terminals', 'attach', before!.id)).data
  await expect.poll(screen, { timeout: 15_000 }).toContain('[still-here]')
  expect(await screen()).toContain('<still-here>')
})

it('reopens a tab that was closed before Hive quit', async () => {
  const [before] = await terminals()
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Control+w')
  await page.getByRole('button', { name: 'Close', exact: true }).last().click()
  await page.locator('.xterm').waitFor({ state: 'detached' })
  await app.close()
  await launch()
  expect(await terminals()).toEqual([])
  // The shortcut does nothing until the layout has loaded.
  await expect.poll(async () => {
    await page.keyboard.press('Control+Shift+t')
    return page.locator('.xterm').count()
  }, { timeout: 10_000, interval: 300 }).toBe(1)
  expect((await terminals()).map((t) => t.id)).toEqual([before!.id])
  await expect.poll(async () => (await call<TerminalSnapshot>('terminals', 'attach', before!.id)).data, { timeout: 15_000 }).toContain('<still-here>')
})

it('brings shells back with their text after the computer restarts', async () => {
  const [before] = await terminals()
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('mkdir -p deep && cd deep && echo "last-$((50+2))"\n')
  const screen = async () => (await call<TerminalSnapshot>('terminals', 'attach', before!.id)).data
  await expect.poll(screen, { timeout: 15_000 }).toContain('last-52')
  await app.close()
  // What a shutdown does to the process that holds the terminals.
  execFileSync('pkill', ['-TERM', '-f', socketPath(join(root, 'data'))])
  await launch()
  await page.locator('.xterm').waitFor()
  await expect.poll(screen, { timeout: 15_000 }).toContain('last-52')
  expect(await screen()).toContain('<still-here>')
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('echo "at-$(basename "$PWD")"\n')
  await expect.poll(screen, { timeout: 15_000 }).toContain('at-deep')
})

it('shows no errors', () => expect(problems).toEqual([]))
