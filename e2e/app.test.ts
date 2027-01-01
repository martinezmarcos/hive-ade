import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { socketPath } from '../src/main/services/host-client'
import type { SystemInfo } from '../src/shared/contract/api'
import { BROWSER_PARTITION, type BrowserPick } from '../src/shared/contract/browser'
import type { Settings } from '../src/shared/contract/settings'
import type { HiveBridge } from '../src/shared/contract/ipc'
import type { AgentActivity, Card, Project, TerminalInfo, TerminalSnapshot, UiState } from '../src/shared/contract/models'

/** HIVE_APP tests a packaged app. Without it, the last build runs on the Electron of node_modules. */
const packaged = process.env['HIVE_APP']
const windows = process.platform === 'win32'
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-e2e-')))
const home = join(root, 'home')
const repo = join(root, 'demo')

/** What is typed, for bash and for the PowerShell that a new terminal gets on Windows. */
const type = windows
  ? {
      env: 'Get-ChildItem env: | % Name | Set-Content "$HOME/env"; echo "ready-$(40+2)"', keep: '$KEPT="still-here"', show: 'echo "<$KEPT>"', again: 'echo "[$KEPT]"',
      deep: 'mkdir deep | Out-Null; cd deep; echo "last-$(50+2)"', where: 'echo "at-$(Split-Path -Leaf $PWD)"'
    }
  : {
      env: 'env > "$HOME/env"; echo ready-$((40+2))', keep: 'KEPT=still-here', show: 'echo "<$KEPT>"', again: 'echo "[$KEPT]"',
      deep: 'mkdir -p deep && cd deep && echo "last-$((50+2))"', where: 'echo "at-$(basename "$PWD")"'
    }

/** What a shutdown does to the process that holds the terminals. */
function stopHost() {
  const path = socketPath(join(root, 'data'))
  if (!windows) return execFileSync('pkill', ['-TERM', '-f', path])
  const name = path.split('\\').at(-1)
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | ? { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${name}*' } | % { Stop-Process -Force $_.ProcessId }`])
}

let app: ElectronApplication
let page: Page
const problems: string[] = []

async function launch(): Promise<void> {
  const data = `--user-data-dir=${join(root, 'data')}`
  app = await _electron.launch({
    ...(packaged ? { executablePath: resolve(packaged), args: [data] } : { args: [resolve('.'), data] }),
    // An empty home keeps the user's shell files, logins and projects out of it.
    env: { ...(process.env as Record<string, string>), HOME: home, USERPROFILE: home, SHELL: '/bin/bash', ELECTRON_RENDERER_URL: '' }
  })
  page = await app.firstWindow()
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
  await page.locator('.wordmark').first().waitFor()
  // What is typed right after Hive opens was lost twice on Windows, and 600 tries did not say why. This tells where the keys went.
  await page.evaluate(() => {
    const keys: string[] = ((window as unknown as { keyLog: string[] }).keyLog = [])
    const note = (what: string, target: EventTarget | null) => {
      const { tagName, className } = (target ?? {}) as HTMLElement
      keys.push(`${Math.round(performance.now())} ${what} ${tagName}.${String(className).slice(0, 40)}`)
      if (keys.length > 80) keys.shift()
    }
    addEventListener('keydown', (e) => note(`${e.key}${e.defaultPrevented ? ' (taken)' : ''}`, e.target), true)
    addEventListener('focusin', (e) => note('focus', e.target), true)
    addEventListener('focusout', (e) => note('blur', e.target), true)
  })
}

/** Playwright also waits for the output to close, and what Hive started can keep that open after it ends. */
async function quit(): Promise<void> {
  const running = app.process()
  const ended = new Promise((resolve) => running.once('exit', resolve))
  await app.evaluate(({ app }) => app.quit()).catch(() => {})
  await ended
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

// First, because it covers the window until it is closed.
it('greets once for the new year', async () => {
  const greeting = page.getByRole('dialog', { name: 'Happy New Year' })
  await greeting.getByRole('button').click()
  await greeting.waitFor({ state: 'detached' })
  await expect.poll(async () => (await call<UiState>('ui', 'get')).greeting).toBe('2027-bee')
  await quit()
  await launch()
  await page.locator('.side-nav').waitFor()
  // The window is another one.
  expect(await page.locator('.greeting').count()).toBe(0)
})

// A failure on another system can only be understood with what was on screen.
afterEach(async ({ task }) => {
  if (task.result?.state !== 'fail') return
  const log = (() => {
    try {
      return readFileSync(join(root, 'data', 'pty-host.log'), 'utf8').slice(-2_000)
    } catch {
      return 'none'
    }
  })()
  const about = await Promise.race([
    Promise.all([terminals(), page.locator('body').innerText(), page.evaluate(() => (window as unknown as { keyLog?: string[] }).keyLog)]).catch(String),
    new Promise((resolve) => setTimeout(resolve, 3_000, 'no answer'))
  ])
  console.error(task.name, JSON.stringify({ about, problems, log }, null, 1))
  await page.screenshot({ path: `dist/e2e-${Date.now()}.png`, timeout: 5_000 }).catch(() => {})
})

afterAll(async () => {
  // Closing every terminal lets the PTY host leave by itself.
  for (const { id } of await terminals().catch(() => [])) await call('terminals', 'close', id)
  if (windows && page) await page.screenshot({ path: 'dist/e2e-end.png' }).catch(() => {})
  if (app) await quit()
  // It stays for a while, and Windows deletes no folder that a process is in.
  if (windows) stopHost()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

// Its library is packed file by file, and without it the blur only stops quietly.
it.runIf(windows)('can keep the blur of Windows without focus', async () => {
  const system = await call<SystemInfo>('system', 'info')
  expect(system.keepsBlur).toBe(system.blursWindows)
})

it('opens a project and sees its changes', async () => {
  const project = await call<Project>('projects', 'add', repo)
  expect(project.worktrees[0]?.branch).toBe('main')
  writeFileSync(join(repo, 'notes.txt'), 'two\n')
  const status = await call<{ unstaged: { path: string }[] }>('git', 'status', project.worktrees[0]!.id)
  expect(status.unstaged.map((f) => f.path)).toEqual(['notes.txt'])
  await page.getByText('demo', { exact: true }).first().waitFor()
})

it('lets the page use the microphone and never the camera', async () => {
  const refused = (what: MediaStreamConstraints) => page.evaluate(async (constraints) => {
    try {
      ;(await navigator.mediaDevices.getUserMedia(constraints)).getTracks().forEach((track) => track.stop())
      return ''
    } catch (error) {
      return (error as DOMException).name
    }
  }, what)
  // Without a microphone in the machine it is not found, which is not a refusal.
  expect(await refused({ audio: true })).not.toBe('NotAllowedError')
  expect(await refused({ audio: true, video: true })).not.toBe('')
  expect(await call<{ phase: string }>('voice', 'get')).toMatchObject({ phase: 'missing' })
})

it('types into a shell that has a clean environment', async () => {
  await page.getByText('demo', { exact: true }).last().click()
  await page.keyboard.press('Control+t')
  await expect.poll(async () => (await terminals()).length).toBe(1)
  await page.locator('.xterm').waitFor()
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type(type.env + '\n')
  const id = (await terminals())[0]!.id
  await expect.poll(async () => (await call<TerminalSnapshot>('terminals', 'attach', id)).data, { timeout: 15_000 }).toContain('ready-42')
  expect(readFileSync(join(home, 'env'), 'utf8')).not.toContain('/.mount_Hive')
  const names = readFileSync(join(home, 'env'), 'utf8').split(/\r?\n/).map((line) => line.split('=')[0]!)
  expect(names.filter((name) => /^(ELECTRON_|CHROME_DESKTOP$|ORIGINAL_XDG_|NODE_ENV$|APPIMAGE$|APPDIR$)/.test(name))).toEqual([])
})

it('pastes an image as the path of a file', async () => {
  // Replaced inside the app, so the test leaves the clipboard of the computer alone.
  await app.evaluate(({ clipboard, nativeImage }) => {
    const png = nativeImage.createFromBitmap(Buffer.alloc(16, 255), { width: 2, height: 2 }).toPNG()
    const item = { types: ['image/png'], getType: async () => new Blob([new Uint8Array(png)], { type: 'image/png' }) }
    const real = { readText: clipboard.readText, read: clipboard.read }
    Object.assign(globalThis, { restoreClipboard: () => Object.assign(clipboard, real) })
    Object.assign(clipboard, { readText: async () => '', read: async () => [item] })
  })
  try {
    const path = await call<string>('system', 'readClipboard')
    expect(readFileSync(path).subarray(1, 4).toString()).toBe('PNG')
    rmSync(path)
    await page.locator('.xterm-helper-textarea').focus()
    await page.keyboard.press('Control+v')
    const id = (await terminals())[0]!.id
    await expect.poll(async () => (await call<TerminalSnapshot>('terminals', 'attach', id)).data).toContain('image-2.png')
    await page.keyboard.press('Control+c')
  } finally {
    await app.evaluate(() => (globalThis as unknown as { restoreClipboard: () => void }).restoreClipboard())
  }
})

it('shows a Markdown file as it reads, with its image, and what an agent adds to it', async () => {
  const guide = join(repo, 'GUIDE.md')
  const text = '# Guide\n\nFirst.\n\n![Dot](dot.png) ![Tracker](https://example.invalid/t.png)\n\n<img src="dot.png" onerror="document.title=1"><script>document.title = 2</script>\n'
  writeFileSync(join(repo, 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  writeFileSync(guide, text)
  await page.keyboard.press('Control+p')
  await page.keyboard.type('GUIDE')
  await page.getByRole('option', { name: /GUIDE\.md/ }).first().click()
  await page.locator('.markdown h1', { hasText: 'Guide' }).waitFor()
  await expect.poll(() => page.locator('.markdown img').evaluateAll((all) => all.map((i) => (i as HTMLImageElement).naturalWidth))).toEqual([1, 1])
  expect(await page.locator('.markdown script').count()).toBe(0)
  expect(await page.title()).toBe('Hive')
  writeFileSync(guide, text + '\nWritten by an agent.\n')
  await page.locator('.markdown .fresh', { hasText: 'Written by an agent.' }).waitFor()
  expect(await page.locator('.markdown .fresh').count()).toBe(1)
  await page.getByRole('radio', { name: 'Edit' }).click()
  await page.locator('.cm-content', { hasText: '# Guide' }).waitFor()
  await page.keyboard.press('Control+w')
  await page.locator('.file-bar').waitFor({ state: 'detached' })
  rmSync(guide)
  rmSync(join(repo, 'dot.png'))
})

it('gives the focus back to the terminal after the palette', async () => {
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Control+k')
  await page.locator('dialog.palette').waitFor()
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toBe('xterm-helper-textarea')
})

it('resizes the terminal once when a side panel slides', async () => {
  for (const key of ['Control+b', 'Control+b', 'Control+l', 'Control+l']) {
    const widths = page.evaluate(() => new Promise<{ seen: number[]; host: number }>((resolve) => {
      const screen = document.querySelector<HTMLElement>('.xterm-screen')!
      const seen = [screen.offsetWidth]
      const until = performance.now() + 900
      const look = () => {
        if (screen.offsetWidth !== seen.at(-1)) seen.push(screen.offsetWidth)
        if (performance.now() < until) requestAnimationFrame(look)
        else resolve({ seen, host: screen.closest<HTMLElement>('.terminal-host')!.clientWidth })
      }
      look()
    }))
    await page.keyboard.press(key)
    const { seen, host } = await widths
    expect(seen, key).toHaveLength(2)
    // It fills the pane, short of one column and the scrollbar.
    expect(host - seen[1]!).toBeGreaterThanOrEqual(0)
    expect(host - seen[1]!).toBeLessThan(20)
  }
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

it.runIf(windows)('shows both kinds of glass in settings until the user closes it', async () => {
  const settings = page.locator('main.settings')
  if (!(await call<SystemInfo>('system', 'info')).blursWindows) {
    await page.keyboard.press('Control+,')
    const row = settings.locator('.setting-row', { hasText: 'Glass shows' })
    await row.getByText('you need Windows 11 22H2').waitFor()
    const choice = row.locator('.choice')
    expect(await choice.textContent()).toContain('Wallpaper')
    expect(await choice.isDisabled()).toBe(true)
    await page.keyboard.press('Escape')
    return void (await settings.waitFor({ state: 'detached' }))
  }
  const intro = settings.locator('.glass-intro')
  const shows = async () => (await call<Settings>('settings', 'get')).appearance.glassShows
  const open = () => page.keyboard.press('Control+,')
  await open()
  await intro.waitFor()
  expect(await shows()).toBe('windows')
  await intro.getByRole('button', { name: /^Wallpaper/ }).click()
  await vi.waitFor(async () => expect(await shows()).toBe('wallpaper'))
  await intro.getByRole('button', { name: /^Windows behind/ }).click()
  await vi.waitFor(async () => expect(await shows()).toBe('windows'))
  await intro.getByRole('button', { name: 'Got it' }).click()
  await intro.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
  await open()
  await settings.locator('.setting-row').first().waitFor()
  expect(await intro.count()).toBe(0)
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
})

it('slides only the cards that move after the board changed size', async () => {
  const [project] = await call<Project[]>('projects', 'list')
  const add = (title: string) => call<Card>('board', 'save', null, { title, notes: '', projectId: project!.id, agentId: 'claude', harnessId: null, place: 'checkout', item: null })
  const [moved, other] = [await add('Moves'), await add('Stays')]
  await call('board', 'move', other.id, 'review', null)
  await page.keyboard.press('Control+Shift+b')
  const card = (id: string) => page.locator(`[data-card="${id}"]`)
  await card(other.id).waitFor()
  const left = async () => (await card(other.id).boundingBox())!.x
  const before = await left()
  await page.evaluate(() => {
    const real = Element.prototype.animate
    const slid: string[] = []
    Object.assign(window, { slid, stopWatching: () => { Element.prototype.animate = real } })
    Element.prototype.animate = function (...args) {
      const id = (this as HTMLElement).dataset['card']
      if (id) slid.push(id)
      return real.apply(this, args)
    }
    document.querySelector<HTMLElement>('main.board')!.style.minWidth = '3000px'
  })
  await expect.poll(left).not.toBe(before)
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await call('board', 'move', moved.id, 'doing', null)
  const slid = () => page.evaluate(() => [...new Set((window as unknown as { slid: string[] }).slid)])
  await expect.poll(slid).toContain(moved.id)
  expect(await slid()).toEqual([moved.id])

  await page.evaluate(() => (window as unknown as { stopWatching: () => void }).stopWatching())
  await call('board', 'remove', [moved.id, other.id])
  await page.keyboard.press('Control+Shift+b')
  await page.locator('main.board').waitFor({ state: 'detached' })
})

it('keeps terminals and settings when the app closes and opens again', async () => {
  const [before] = await terminals()
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type(type.keep + '\n')
  await call('settings', 'update', { terminal: { fontSize: 17 } })
  await quit()
  await launch()
  expect((await terminals()).map((t) => t.id)).toEqual([before!.id])
  expect((await call<{ terminal: { fontSize: number } }>('settings', 'get')).terminal.fontSize).toBe(17)
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type(type.show + '\n')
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
  await page.keyboard.type(type.again + '\n')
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
  await quit()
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
  await page.keyboard.type(type.deep + '\n')
  const screen = async () => (await call<TerminalSnapshot>('terminals', 'attach', before!.id)).data
  await expect.poll(screen, { timeout: 15_000 }).toContain('last-52')
  await quit()
  // Screens are saved a moment after new output, and nothing asks Windows programs to finish.
  if (windows) await new Promise((resolve) => setTimeout(resolve, 4_000))
  stopHost()
  await launch()
  await page.locator('.xterm').waitFor()
  await expect.poll(screen, { timeout: 15_000 }).toContain('last-52')
  expect(await screen()).toContain('<still-here>')
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type(type.where + '\n')
  await expect.poll(screen, { timeout: 15_000 }).toContain('at-deep')
})

it.runIf(process.env['HIVE_AGENTS'])('finds the agents that npm installed', async () => {
  const agents = await call<{ id: string; version: string | null }[]>('agents', 'list')
  for (const id of ['claude', 'codex', 'opencode']) expect(agents.find((a) => a.id === id)?.version, id).toMatch(/^\d+\./)
})

// Hive finds the process through /proc, which only Linux has.
it.skipIf(process.platform !== 'linux')('follows an agent typed into a shell and answers its question', async () => {
  const conversation = join(home, '.claude/projects', repo.replace(/[^a-zA-Z0-9]/g, '-'), 'e2e-session.jsonl')
  const line = (type: string, block: object) => JSON.stringify({ type, timestamp: new Date().toISOString(), message: { content: [block] } })
  const question = { question: 'Own line?', options: [{ label: 'Yes' }, { label: 'No' }] }
  mkdirSync(join(home, '.claude/sessions'), { recursive: true })
  mkdirSync(join(conversation, '..'), { recursive: true })
  writeFileSync(conversation, line('assistant', { type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: { questions: [question] } }) + '\n')
  // Stands in for Claude Code: it says which conversation it is in, waits for one key, and writes the answer down.
  writeFileSync(join(home, 'claude'), [
    '#!/bin/bash',
    `echo '{"sessionId":"e2e-session","cwd":"${repo}","name":"Typed agent","status":"waiting"}' > "$HOME/.claude/sessions/$$.json"`,
    'read -rsn1 key',
    `echo '${line('user', { type: 'tool_result', tool_use_id: 'q', content: 'KEY' })}' | sed "s/KEY/key-$key/" >> '${conversation}'`,
    'read -rsn1 key', ''
  ].join('\n'), { mode: 0o755 })

  const [project] = await call<Project[]>('projects', 'list')
  const { id } = await call<TerminalInfo>('terminals', 'create', { worktreeId: project!.worktrees[0]!.id, cols: 80, rows: 24 })
  const mine = async () => (await call<AgentActivity[]>('activity', 'watch')).find((a) => a.terminalId === id)
  try {
    expect(await mine()).toBeUndefined()
    await call('terminals', 'write', id, '"$HOME/claude"\r')
    await expect.poll(async () => (await mine())?.question?.id, { timeout: 15_000 }).toBe('q')
    expect(await mine()).toMatchObject({ agent: 'claude', title: 'Typed agent', state: 'needs-input' })
    await call('activity', 'answer', id, 'q', 1)
    await expect.poll(async () => (await mine())?.steps[0]?.lines.at(-1)?.text, { timeout: 10_000 }).toBe('key-2')
    expect((await mine())!.question).toBeNull()
  } finally {
    await call('activity', 'unwatch')
    await call('terminals', 'close', id)
  }
})

it.skipIf(windows)('comments on a line and sends the review to the agent of the worktree', async () => {
  // Says what Claude Code says through its hooks, and keeps what it is sent.
  const agent = join(home, 'agent')
  writeFileSync(agent, `#!/bin/bash
[ "$1" = --version ] && { echo 9.9.9; exit; }
stty -echo
printf '\\033[?2004hfree'
while read -r line; do
  printf '%s\\n' "$line" >> ${agent}.got
  case "$line" in
    trust) printf 'ready 12345678' > "$HIVE_SIGNAL_FILE";;
    *201~*) printf 'working 12345678' > "$HIVE_SIGNAL_FILE";;
  esac
done
`, { mode: 0o755 })
  await call('settings', 'update', { agents: { claude: { command: agent } } })
  const [project] = await call<Project[]>('projects', 'list')
  const worktreeId = project!.worktrees[0]!.id
  const { id } = await call<TerminalInfo>('terminals', 'create', { worktreeId, cols: 80, rows: 24, agentId: 'claude' })
  await expect.poll(async () => (await call<TerminalSnapshot>('terminals', 'attach', id)).data, { timeout: 15_000 }).toContain('free')

  await page.keyboard.press('Control+Shift+r')
  const file = page.locator('[data-review-path="notes.txt"]')
  await file.locator('.review-line-plus').first().waitFor({ state: 'attached' })
  await file.locator('.review-gutter .cm-gutterElement', { hasText: '+1' }).click()
  await page.getByLabel('Review comment').fill('Say it in words')
  await page.keyboard.press('Control+Enter')
  await page.getByRole('button', { name: 'Send to agent (1)' }).click()
  const dialog = page.getByRole('dialog', { name: 'Send review to agent' })
  await dialog.locator('.review-target input:enabled').first().check()
  const send = dialog.getByRole('button', { name: 'Send', exact: true })
  await send.click()
  // Until it says it has started, it may be asking whether to trust the folder.
  await dialog.getByText('has not started yet').waitFor()
  expect(existsSync(`${agent}.got`)).toBe(false)
  await call('terminals', 'write', id, 'trust\r')
  await expect.poll(async () => {
    // The dialog closes by itself once the review is sent.
    if (await send.isVisible()) await send.click({ timeout: 500 }).catch(() => {})
    return page.getByText('Review sent.').count()
  }, { timeout: 15_000, interval: 300 }).toBe(1)
  expect(readFileSync(`${agent}.got`, 'utf8')).toContain('1. notes.txt, line 1:\n```\ntwo\n```\nSay it in words')
  expect(await call('review', 'get', worktreeId)).toMatchObject({ comments: [] })
  // What the agent does next can be read apart from what was reviewed already.
  await page.getByRole('button', { name: 'Since last review' }).click()
  await page.getByText('Nothing has changed since the last review.').waitFor()
  // As the explorer does. Without it Hive only looks while its window has the focus.
  await call('files', 'list', worktreeId, '')
  writeFileSync(join(project!.path, 'after.txt'), 'fixed\n')
  await page.locator('[data-review-path="after.txt"]').waitFor({ timeout: 15_000 })
  expect(await page.locator('[data-review-path]').count()).toBe(1)
  await call('terminals', 'close', id)
})

/** A stand-in for Claude Code: it changes a file on each message, and runs its hooks as Claude Code does. */
it.skipIf(windows)('sends an agent back until the checks of its harness pass', async () => {
  const [project] = await call<Project[]>('projects', 'list')
  const agent = join(root, 'claude-harness')
  writeFileSync(agent, `#!${process.execPath}
const { spawnSync } = require('node:child_process')
const { writeFileSync } = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.0.0'); process.exit() }
const args = process.argv.slice(2)
writeFileSync(__filename + '.args', JSON.stringify(args))
const { hooks } = JSON.parse(args[args.indexOf('--settings') + 1])
const fire = (event, again = false) => hooks[event].flatMap((h) => h.hooks).map(({ command }) => spawnSync('sh', ['-c', command], {
  input: JSON.stringify({ session_id: 'harness-1234', stop_hook_active: again }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: process.cwd() }
}))
fire('SessionStart')
console.log('ready to work')
process.stdin.once('data', () => {
  fire('UserPromptSubmit')
  writeFileSync('checked.txt', 'bad')
  const back = fire('Stop').find((r) => r.status === 2)
  console.log('told: ' + back?.stderr)
  writeFileSync('checked.txt', 'good')
  fire('Stop', true)
})
setInterval(() => {}, 1000)
`, { mode: 0o755 })
  await call('settings', 'update', { agents: { claude: { command: agent } } })
  await call('agents', 'refresh')
  await page.keyboard.press('Control+Shift+J')
  await page.getByRole('button', { name: /^Code Reviewer/ }).click()
  await page.getByLabel(/^Checks/).fill('echo "it is $(cat checked.txt)"\ngrep good checked.txt')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  const find = async () => (await terminals()).find((t) => t.harness?.name === 'Code Reviewer')
  await expect.poll(find).toBeTruthy()
  const { id, worktreeId } = (await find())!
  expect(worktreeId).toBe(project!.worktrees[0]!.id)
  const screen = async () => (await call<TerminalSnapshot>('terminals', 'attach', id)).data
  await expect.poll(screen, { timeout: 15_000 }).toContain('ready to work')
  await call('terminals', 'write', id, 'go\r')
  await page.locator('.pane-heading').getByRole('status', { name: 'Checks passed' }).waitFor({ timeout: 15_000 })
  expect(await screen()).toContain('it is bad')
  expect((await find())!.agent!.state).toBe('done')
  const args = JSON.parse(readFileSync(`${agent}.args`, 'utf8')) as string[]
  expect(args[args.indexOf('--append-system-prompt') + 1]).toContain('You review changes.')
  expect(JSON.parse(args[args.indexOf('--settings') + 1]!)).toMatchObject({ permissions: { deny: expect.arrayContaining(['Edit', 'Write']) } })
  await call('terminals', 'close', id)
  rmSync(join(project!.path, 'checked.txt'))
})

it.skipIf(windows)('works on a card in a worktree of its own, and brings it to review', async () => {
  const agent = join(root, 'claude-card')
  writeFileSync(agent, `#!/bin/bash
[ "$1" = --version ] && { echo 2.0.0; exit; }
printf '%s\\n' "$@" > ${agent}.args
printf 'working 12345678' > "$HIVE_SIGNAL_FILE"
until [ -f ${agent}.end ]; do sleep 0.1; done
printf 'done 12345678' > "$HIVE_SIGNAL_FILE"
sleep 1000
`, { mode: 0o755 })
  await call('settings', 'update', { agents: { claude: { command: agent } } })
  await call('agents', 'refresh')
  const inColumn = (name: string) => page.locator(`[data-column=${name}] .board-card:not(.ghost)`)
  await page.keyboard.press('Control+Shift+B')
  for (const title of ['Say it in words', 'Later']) {
    await page.getByLabel('Add a card').fill(title)
    await page.keyboard.press('Enter')
    await inColumn('todo').getByRole('button', { name: title, exact: true }).waitFor()
  }
  // With the mouse, to another column.
  const from = (await inColumn('todo').last().boundingBox())!
  const to = (await page.locator('[data-column=done]').boundingBox())!
  await page.mouse.move(from.x + 30, from.y + 15)
  await page.mouse.down()
  await page.mouse.move(to.x + 60, to.y + 200, { steps: 10 })
  await page.locator('[data-column=done] .board-card.dragged').waitFor()
  await page.mouse.up()
  await expect.poll(async () => (await call<Card[]>('board', 'list')).map((c) => c.column)).toEqual(['todo', 'done'])

  await inColumn('todo').getByRole('button', { name: 'Start', exact: true }).click()
  await inColumn('doing').getByText('Working').waitFor({ timeout: 15_000 })
  const card = (await call<Card[]>('board', 'list')).find((c) => c.title === 'Say it in words')!
  const [project] = await call<Project[]>('projects', 'list')
  expect(project!.worktrees.find((w) => w.id === card.worktreeId)).toMatchObject({ branch: card.branch, isPrimary: false })
  await expect.poll(() => existsSync(`${agent}.args`) && readFileSync(`${agent}.args`, 'utf8')).toContain('Say it in words')
  writeFileSync(`${agent}.end`, '')
  await inColumn('review').getByText('Finished').waitFor({ timeout: 15_000 })

  // Another card changes the same file in its own worktree.
  const later = (await call<Card[]>('board', 'list')).find((c) => c.title === 'Later')!
  await call('board', 'move', later.id, 'todo', null)
  const other = await call<Card>('board', 'start', later.id)
  for (const worktree of (await call<Project[]>('projects', 'list'))[0]!.worktrees) if ([card.worktreeId, other.worktreeId].includes(worktree.id)) writeFileSync(join(worktree.path, 'both.txt'), worktree.name)
  await page.getByText('both.txt also changed in Later').waitFor({ timeout: 25_000 })
  await page.getByText('both.txt also changed in Say it in words').click()
  await page.locator('.board-dialog').getByText('They may conflict when you merge.').waitFor()
  await page.keyboard.press('Escape')
  await inColumn('review').nth(1).waitFor({ timeout: 15_000 })
  await call('board', 'move', later.id, 'done', null)
  await page.getByText('both.txt also changed in Later').waitFor({ state: 'detached' })
  await call('terminals', 'close', other.terminalId)
  await call('worktrees', 'remove', other.worktreeId, { force: true })
  await quit()
  await launch()
  expect((await call<Card[]>('board', 'list')).map((c) => [c.title, c.column]).sort()).toEqual([['Later', 'done'], ['Say it in words', 'review']])
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await inColumn('review').getByRole('button', { name: 'Open' }).click()
  await page.locator('.xterm').waitFor()
  await call('terminals', 'close', card.terminalId)
  await call('worktrees', 'remove', card.worktreeId, { force: true })
})

type WebviewTag = HTMLElement & { src: string; getWebContentsId(): number; loadURL(url: string): Promise<void>; executeJavaScript(code: string): Promise<unknown> }

const webview = '.browser-page[data-shown=true] webview'
/** As the user does, beside the agent or in a tab of its own. Gives the id Hive knows the page by. */
async function openPage(address: string): Promise<number> {
  await page.keyboard.press('Control+Shift+L')
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Address')
  await page.keyboard.type(address)
  await page.keyboard.press('Enter')
  await page.locator(webview + '[data-painted=true]').waitFor()
  await page.getByRole('button', { name: 'Reload page' }).waitFor()
  return page.evaluate((webview) => document.querySelector<WebviewTag>(webview)!.getWebContentsId(), webview)
}
const inPage = <T>(code: string) => page.evaluate(([webview, code]) => document.querySelector<WebviewTag>(webview)!.executeJavaScript(code), [webview, code] as const) as Promise<T>
/** With the mouse, at a point of the page in its own px. */
const clickPage = async (x: number, y: number) => {
  const box = (await page.locator(webview).boundingBox())!
  const scale = box.width / (await inPage<number>('innerWidth'))
  await page.mouse.move(box.x + x * scale - 3, box.y + y * scale)
  await page.mouse.click(box.x + x * scale, box.y + y * scale)
}
/** As the keyboard does with the page focused. Keys of Playwright only go to the window. */
const pressInPage = (keyCode: string, ...modifiers: ('control' | 'shift' | 'alt')[]) => app.evaluate(({ webContents }, [keyCode, modifiers]) => {
  const target = webContents.getAllWebContents().find((c) => c.getType() === 'webview')!
  for (const type of ['keyDown', 'keyUp'] as const) target.sendInputEvent({ type, keyCode, modifiers })
}, [keyCode, modifiers] as const)
const pagesOpen = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((c) => c.getType() === 'webview').length)

async function shop() {
  const requests: string[] = []
  const server = createServer((request, response) => {
    requests.push(request.url!)
    if (request.url === '/never') return
    if (request.url === '/file') response.setHeader('content-disposition', 'attachment; filename="a.bin"')
    response.setHeader('content-type', 'text/html')
    response.end(request.url !== '/' && !request.url!.startsWith('/?') ? '<title>Other</title><p>Other page' : `<!doctype html><title>Shop</title><body style="margin:0;background:#fff">
<main><button class="buy css-1x2y3z" style="position:absolute;left:40px;top:60px;width:160px;height:50px;border:0;background:#f00;color:#fff">Buy <b>now</b></button>
<form id="login" style="position:absolute;left:40px;top:200px"><input type="hidden" name="csrf" value="hidden-token"><input type="password" value="hunter2"><input name="who" value="typed"></form>
<div id="note" data-testid="note" data-session="data-secret" onclick="go('handler-secret')" contenteditable style="position:absolute;left:40px;top:260px;width:200px;height:40px">written-secret<a href="/x?key=query-secret">x</a></div>
<a id="tab" target="_blank" href="/other" style="position:absolute;left:40px;top:150px">Other</a></main>
<script>
  window.clicks = 0; document.querySelector('button').onclick = () => window.clicks++
  function BuyButton() {} function Shop() {}
  document.querySelector('button')['__reactFiber$x'] = { type: 'button', return: { type: BuyButton, return: { type: Shop, return: null } } }
  window.popup = String(window.open('/popup'))
  navigator.geolocation.getCurrentPosition(() => { window.place = 'given' }, (e) => { window.place = 'refused ' + e.code })
</script>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const close = () => {
    server.closeAllConnections()
    server.close()
  }
  return { origin, requests, close }
}

it('opens a web page that can do no harm, and points at an element of it', async () => {
  const { origin, requests, close } = await shop()
  await page.evaluate(() => {
    const seen: unknown[] = []
    Object.assign(window, { seen })
    for (const name of ['browser.shortcut', 'browser.downloadBlocked']) (window as unknown as { hiveBridge: HiveBridge }).hiveBridge.on(name, (what) => seen.push({ name, ...(what as object) }))
  })
  const seen = () => page.evaluate(() => (window as unknown as { seen: unknown[] }).seen)
  try {
    expect((await call<SystemInfo>('system', 'info')).embedsPages).toBe(true)
    // An element is found where it is seen, also when the user zooms the window.
    for (const _ of [1, 2]) await page.keyboard.press('Control+=')
    // A first server that does not answer holds nothing up.
    await page.keyboard.press('Control+Shift+L')
    const address = page.getByLabel('Address')
    await expect.poll(() => address.evaluate((e) => e === document.activeElement)).toBe(true)
    await page.keyboard.type(`${origin}/never`)
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Stop loading' }).waitFor()
    await expect.poll(() => requests).toContain('/never')
    const id = await openPage(`${origin}/?token=secret#part`)
    const viewport = await inPage<{ width: number; height: number }>('({ width: innerWidth, height: innerHeight })')
    const hole = (await page.locator('.browser-hole').boundingBox())!
    expect(await page.locator(webview).boundingBox()).toEqual(hole)
    expect(hole.width / viewport.width).toBeCloseTo(1.2, 1)

    expect(await inPage('[typeof hiveBridge, typeof require, typeof process, window.popup].join()')).toBe('undefined,undefined,undefined,null')
    await expect.poll(() => inPage('window.place')).toBe('refused 1')
    expect(await inPage('navigator.userAgent')).not.toMatch(/hive|electron/i)
    expect(await inPage(`navigator.permissions.query({ name: 'clipboard-read' }).then((p) => p.state)`)).toBe('denied')
    expect(requests).not.toContain('/popup')
    expect(await pagesOpen()).toBe(1)

    const picking = call<BrowserPick | null>('browser', 'pick', id)
    await expect.poll(() => inPage(`document.querySelectorAll('[popover]').length`)).toBe(1)
    await clickPage(50, 70)
    const { element, thumbnail } = (await picking)!
    expect(element).toMatchObject({
      url: `${origin}/`, title: 'Shop', selector: 'button.buy', tag: 'button', role: 'button', name: 'Buy now', text: 'Buy now',
      rect: { x: 40, y: 60, width: 160, height: 50 }, viewport, component: { framework: 'react', names: ['BuyButton', 'Shop'], file: null }
    })
    expect(element.styles).toMatchObject({ position: 'absolute', 'background-color': 'rgb(255, 0, 0)' })
    expect(element.html).toContain('<b>now</b>')
    expect(await inPage('[window.clicks, document.querySelectorAll("[popover]").length].join()')).toBe('0,0')
    expect(thumbnail).toMatch(/^data:image\/png/)
    // The button with a little of what is around it, and nothing of the box that was drawn over it.
    const colors = await app.evaluate(({ nativeImage }, path) => {
      const image = nativeImage.createFromPath(path)
      const { width, height } = image.getSize()
      const pixels = image.toBitmap()
      const at = (x: number, y: number) => [...pixels.subarray((Math.round(y * height) * width + Math.round(x * width)) * 4).subarray(0, 3)].reverse().join()
      return { ratio: width / height, corner: at(0.01, 0.03), edge: at(0.07, 0.5), inside: at(0.1, 0.25) }
    }, element.screenshot!)
    expect(colors).toMatchObject({ corner: '255,255,255', edge: '255,0,0', inside: '255,0,0' })
    expect(colors.ratio).toBeCloseTo(176 / 66, 1)

    const form = call<BrowserPick | null>('browser', 'pick', id)
    await expect.poll(() => inPage(`document.querySelectorAll('[popover]').length`)).toBe(1)
    // The page cannot choose for the user.
    await inPage(`document.querySelector('button').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 70 })); 0`)
    await clickPage(120, 211)
    const field = (await form)!.element
    expect(field.tag).toBe('input')
    expect(JSON.stringify(field)).not.toMatch(/hunter2|hidden-token|typed/)

    const note = call<BrowserPick | null>('browser', 'pick', id)
    await expect.poll(() => inPage(`document.querySelectorAll('[popover]').length`)).toBe(1)
    await clickPage(200, 290)
    const written = (await note)!.element
    expect(written.html).toContain('data-testid="note"')
    expect(JSON.stringify(written)).not.toMatch(/(data|handler|written|query)-secret/)

    const stopped = call('browser', 'pick', id)
    await expect.poll(() => inPage(`document.querySelectorAll('[popover]').length`)).toBe(1)
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('WEBVIEW')
    await pressInPage('Escape')
    expect(await stopped).toBeNull()
    await expect.poll(() => inPage(`document.querySelectorAll('[popover]').length`)).toBe(0)

    await pressInPage('R', 'control')
    await pressInPage('C', 'control')
    await pressInPage('B', 'control', 'shift')
    await expect.poll(seen).toEqual([
      { name: 'browser.shortcut', contentsId: id, action: 'browser.reload', digit: null },
      { name: 'browser.shortcut', contentsId: id, action: 'board.open', digit: null }
    ])
    // Hive does what they say, and the page is still there after another view.
    await page.locator('.board-columns').waitFor()
    expect(await page.locator(webview).count()).toBe(0)
    const loads = requests.length
    await page.locator('.tree-select').first().click()
    await page.locator(webview).waitFor()
    expect(requests.length).toBe(loads)

    // A page cannot stay on screen under the address of another.
    const here = await address.inputValue()
    const before = requests.filter((url) => url === '/never').length
    await inPage(`setTimeout(() => { location.href = '/never' }); 0`)
    await expect.poll(() => requests.filter((url) => url === '/never').length).toBe(before + 1)
    await page.getByRole('button', { name: 'Stop loading' }).waitFor()
    expect(await address.inputValue()).toBe(here)
    await page.getByRole('button', { name: 'Stop loading' }).click()
    await page.getByRole('button', { name: 'Reload page' }).waitFor()

    // Neither the page nor the window gets to a file.
    await inPage(`location.href = 'file:///etc/passwd'; 0`)
    await page.evaluate((webview) => document.querySelector<WebviewTag>(webview)!.loadURL('file:///etc/hosts').catch(() => {}), webview)
    expect(await inPage('document.body.innerText')).not.toContain('localhost')
    await page.evaluate(([webview, url]) => document.querySelector<WebviewTag>(webview)!.loadURL(url), [webview, origin + '/'] as const)

    await inPage(`const a = document.createElement('a'); a.href = '/file'; document.body.append(a); a.click(); 0`)
    await expect.poll(seen).toContainEqual({ name: 'browser.downloadBlocked', contentsId: id })
    await page.getByText('Downloads do not work here.').waitFor()
    // A link to a new tab opens in the same page.
    await clickPage(50, 160)
    await expect.poll(() => inPage('location.pathname + document.title')).toBe('/otherOther')
    expect(await pagesOpen()).toBe(1)

    await inPage(`document.cookie = 'kept=1; max-age=1000'; 0`)
    await call('browser', 'clearData')
    await expect.poll(() => inPage('document.cookie')).toBe('')

    await page.locator(webview).focus()
    await pressInPage('W', 'control')
    await expect.poll(pagesOpen).toBe(0)
    await expect(call('browser', 'pick', id)).rejects.toThrow('no longer open')
    await openPage(origin)
    await page.getByRole('button', { name: /^Close pane/ }).click()
    await expect.poll(pagesOpen).toBe(0)
    // One that may not exist never starts.
    for (const [src, partition] of [['file:///etc/passwd', BROWSER_PARTITION], [origin, 'persist:other'], [origin, '']] as const) {
      await page.evaluate(([src, partition]) => {
        const view = document.createElement('webview')
        if (partition) view.setAttribute('partition', partition)
        view.setAttribute('src', src)
        document.body.append(Object.assign(document.createElement('div'), { className: 'e2e-refused' }))
        document.querySelector('.e2e-refused:last-child')!.append(view)
      }, [src, partition] as const)
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(await pagesOpen()).toBe(0)
  } finally {
    await page.evaluate(() => document.querySelectorAll('.e2e-refused').forEach((e) => e.remove()))
    await page.keyboard.press('Control+0')
    close()
  }
})

it.skipIf(windows)('sends the element to the agent of the worktree, as it was shown', async () => {
  const agent = join(home, 'browser-agent')
  writeFileSync(agent, `#!/bin/bash
[ "$1" = --version ] && { echo 2.0.0; exit; }
printf '%s\\n' "$@" > ${agent}.args
sleep 1000
`, { mode: 0o755 })
  await call('settings', 'update', { agents: { claude: { command: agent } } })
  await call('agents', 'refresh')
  const before = (await terminals()).map((t) => t.id)
  const { origin, close } = await shop()
  try {
    await openPage(origin)
    await page.getByRole('button', { name: 'Point at an element' }).click()
    await expect.poll(() => inPage(`document.querySelectorAll('[popover]').length`)).toBe(1)
    await clickPage(50, 70)
    const card = page.getByRole('form', { name: 'Comment on the element' })
    await card.getByText('BuyButton').waitFor()
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Comment')
    await page.keyboard.type('Make it blue')
    await card.getByText('New Claude Code').click()
    await card.getByRole('button', { name: 'What the agent gets' }).click()
    const shown = (await card.locator('pre').textContent())!
    expect(shown).toMatch(/^Make it blue\n[^]*button\.buy/)
    await card.getByRole('button', { name: 'Send' }).click()
    // Who goes on to type somewhere else stays there.
    await page.getByLabel('Address').click()
    await page.getByText('Sent to Claude Code.').waitFor()
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Address')
    await expect.poll(() => existsSync(`${agent}.args`) && readFileSync(`${agent}.args`, 'utf8'), { timeout: 15_000 }).toContain(shown)
  } finally {
    close()
    for (const { id } of await terminals()) if (!before.includes(id)) await call('terminals', 'close', id)
  }
})

it('shows no errors', () => expect(problems).toEqual([]))
