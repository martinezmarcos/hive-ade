import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { Session as Inspector } from 'node:inspector'
import { cpus, release, tmpdir, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, type CDPSession, type ElectronApplication, type Page } from 'playwright-core'
import { spawn as openPty } from 'node-pty'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { shellCommand } from '../src/main/services/command'
import { socketPath } from '../src/main/services/host-client'
import { Session } from '../src/pty-host/session'
import { METHODS, type HiveBridge } from '../src/shared/contract/ipc'
import { ACTION_IDS, bindingsFor, KEYBINDINGS, type ActionId } from '../src/shared/contract/keybindings'
import type { Settings } from '../src/shared/contract/settings'
import type { AutomationInput, GitCommit, PaneContent, Project, ReviewChanges, TerminalInfo, UiState, Worktree, WorktreeLayout } from '../src/shared/contract/models'

/**
 * Measures the real app: it finds every control on screen and clicks it, presses every shortcut, times
 * every call of the contract that needs no outside service, and puts load on it. HIVE_PERF turns it on.
 * It reports and sets no limits, because shared runners vary. The results are in dist/perf.
 * HIVE_PERF_PARTS picks some of them, and HIVE_PERF_SHARD (`0/6`) a share of the controls, to run them side by side.
 */
const packaged = process.env['HIVE_APP']
const windows = process.platform === 'win32'
const REPEATS = Number(process.env['HIVE_PERF_REPEATS'] ?? 3)
const CRAWL_MS = Number(process.env['HIVE_PERF_MINUTES'] ?? 25) * 60_000
const parts = process.env['HIVE_PERF_PARTS']?.split(',')
const part = (name: string) => it.runIf(!parts || parts.includes(name))
const [shard, shards] = (process.env['HIVE_PERF_SHARD'] ?? '0/1').split('/').map(Number) as [number, number]
const out = resolve(process.env['HIVE_PERF_OUT'] ?? 'dist/perf')
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

type Sample = { input: number; settled: number; blocked: number; changed: boolean }
type Row = { area: string; name: string; samples: Sample[]; note?: string }
type Stat = { name: string; n: number; p50: number; p95: number; max: number; note?: string }
type Control = { key: string; index: number; kind: string }

const report = {
  system: { platform: process.platform, release: release(), cpu: cpus()[0]?.model, cores: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30), packaged: !!packaged, gpu: '' as unknown },
  controls: [] as Row[],
  unreachable: [] as { area: string; name: string; why: string }[],
  shortcuts: [] as Row[],
  calls: [] as Stat[],
  notCalled: [] as string[],
  scenarios: [] as (Stat & { unit: string })[],
  problems: [] as string[]
}

const sorted = (values: number[]) => [...values].sort((a, b) => a - b)
const at = (values: number[], q: number) => sorted(values)[Math.min(values.length - 1, Math.ceil(values.length * q) - 1)] ?? 0
const round = (n: number) => Math.round(n * 10) / 10
const stat = (name: string, values: number[], note?: string): Stat =>
  ({ name, n: values.length, p50: round(at(values, 0.5)), p95: round(at(values, 0.95)), max: round(at(values, 1)), ...(note ? { note } : {}) })
const scenario = (name: string, unit: string, values: number[], note?: string) => {
  report.scenarios.push({ ...stat(name, values, note), unit })
  save()
}
function save() {
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'results.json'), JSON.stringify(report, null, 1))
}

/** Runs in the page. Input comes from Playwright, so Chromium times it like a person's. */
function install() {
  type Entry = { start: number; duration: number }
  const state = { begun: 0, last: 0, changed: false, events: [] as Entry[], tasks: [] as Entry[] }
  const w = window as unknown as { perf: object; perfInstalled?: boolean }
  if (w.perfInstalled) return
  w.perfInstalled = true
  const keep = (list: Entry[]) => (entries: PerformanceObserverEntryList) => {
    for (const e of entries.getEntries()) list.push({ start: e.startTime, duration: e.duration })
  }
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) if (/^(pointerdown|pointerup|click|keydown|keyup|input|mousedown|mouseup|contextmenu)$/.test(e.name)) state.events.push({ start: e.startTime, duration: e.duration })
  }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit)
  new PerformanceObserver((l) => keep(state.tasks)(l)).observe({ type: 'longtask' })
  // Terminal output is not part of what a click does to the page.
  new MutationObserver((list) => {
    if (!list.some((m) => !(m.target instanceof Element ? m.target : m.target.parentElement)?.closest('.xterm, time') && m.attributeName !== 'data-perf')) return
    state.last = performance.now()
    state.changed = true
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
  let first = 0
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, (e) => { first ||= e.timeStamp }, true)
  w.perf = {
    begin() {
      first = 0
      Object.assign(state, { begun: performance.now(), last: 0, changed: false })
      state.events.length = state.tasks.length = 0
    },
    async end(quiet: number, cap: number) {
      const from = performance.now()
      while (performance.now() - from < cap) {
        await new Promise((r) => setTimeout(r, 20))
        // Nothing yet can mean that code or an answer is still on its way.
        if (performance.now() - Math.max(state.last, from) >= (state.changed ? quiet : quiet * 2)) break
      }
      const start = first || state.begun
      return {
        input: Math.max(0, ...state.events.map((e) => e.duration)),
        settled: state.last > start ? state.last - start : 0,
        blocked: state.tasks.filter((t) => t.start + t.duration > start).reduce((n, t) => n + t.duration, 0),
        changed: state.changed
      }
    },
    controls() {
      const layers = [...document.querySelectorAll('dialog[open], :popover-open:not([role=tooltip])')]
      const scope = layers.at(-1) ?? document
      const seen = new Map<string, number>()
      const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
      const result: { key: string; index: number; kind: string }[] = []
      document.querySelectorAll('[data-perf]').forEach((el) => el.removeAttribute('data-perf'))
      const all = scope.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [role=tab], [role=option], [role=switch], [role=slider], [role=treeitem], [role=separator][tabindex]')
      for (const el of all) {
        const box = el.getBoundingClientRect()
        if (!box.width || !box.height || !el.checkVisibility({ visibilityProperty: true }) || el.matches(':disabled, [aria-disabled=true]') || el.closest('[inert], .xterm, [aria-hidden=true]')) continue
        // The copy a select or a switch keeps for forms. People press the button in front of it.
        if (el.matches('input, select') && el.tabIndex < 0) continue
        const field = el.matches('input, select, textarea, [role=combobox], [aria-haspopup=listbox], .choice, [role=switch]') || !text(el)
        const own = el.getAttribute('aria-label') || el.title.split(' · ')[0] || text(el) || (el as HTMLInputElement).placeholder || (el as HTMLInputElement).name
        const around = field ? text(el.closest('li, label')).slice(0, 40) : ''
        const region = el.closest('dialog, [popover], aside, nav, main, footer, header, .pane, .tabs')
        const place = region?.querySelector('h1, h2')?.textContent || region?.getAttribute('aria-label') || region?.className.toString().split(' ')[0] || region?.tagName.toLowerCase() || 'app'
        const base = `${place} › ${around && !own?.includes(around) ? around + ' › ' : ''}${(own || el.className || el.tagName).slice(0, 60)}`.replace(/\d+/g, '#')
        const n = (seen.get(base) ?? 0) + 1
        seen.set(base, n)
        // Rows of a list do the same thing. Two of them are enough.
        if (n > 2) continue
        el.setAttribute('data-perf', String(result.length))
        const type = el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase()
        result.push({ key: n > 1 ? `${base} (${n})` : base, index: result.length, kind: type })
      }
      return result
    }
  }
}

let root: string, home: string, repo: string, big: string
let app: ElectronApplication
let page: Page
let cdp: CDPSession
let base: { settings: Settings; ui: UiState; projects: Project[]; tree: Worktree; second: Worktree; head: string; status: string }

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 })

async function raw(namespace: string, method: string, args: unknown[]): Promise<{ ms: number; value: unknown; error: string | null }> {
  return page.evaluate(async ([n, m, a]) => {
    const start = performance.now()
    const result = await (window as unknown as { hiveBridge: HiveBridge }).hiveBridge.call(n, m, a)
    return { ms: performance.now() - start, value: result.ok ? result.value : null, error: result.ok ? null : result.message }
  }, [namespace, method, args] as const)
}
async function call<T>(namespace: string, method: string, ...args: unknown[]): Promise<T> {
  const { value, error } = await raw(namespace, method, args)
  if (error) throw new Error(`${namespace}.${method}: ${error}`)
  return value as T
}

/** Without the variables of the terminal it runs in, which can name the real logins of whoever runs it. */
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|CODEX|HIVE|ANTHROPIC|OPENAI|OPENCODE|GEMINI|GH_|GITHUB_|XDG_(CONFIG|DATA|STATE|CACHE)_HOME)/.test(name))) as Record<string, string>

async function launch(): Promise<void> {
  const args = [`--user-data-dir=${join(root, 'data')}`, ...(process.env['HIVE_PERF_ARGS']?.split(' ') ?? [])]
  app = await _electron.launch({
    ...(packaged ? { executablePath: resolve(packaged), args } : { args: [resolve('.'), ...args] }),
    env: { ...cleanEnv(), HOME: home, USERPROFILE: home, SHELL: '/bin/bash', ELECTRON_RENDERER_URL: '' }
  })
  page = await app.firstWindow()
  page.on('pageerror', (error) => report.problems.push(error.message))
  page.on('console', (message) => message.type() === 'error' && report.problems.push(message.text()))
  await page.locator('.side-nav').waitFor()
  await page.evaluate(install)
}
async function quit(): Promise<void> {
  const running = app.process()
  const ended = new Promise((done) => running.once('exit', done))
  await app.evaluate(({ app }) => ((globalThis as unknown as { realQuit?: () => void }).realQuit ?? app.quit.bind(app))()).catch(() => {})
  await ended
}
/** What leaves the app does nothing here. The click still goes all the way to the main process. */
async function hold(): Promise<void> {
  await app.evaluate(({ app, shell, dialog, BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]!
    Object.assign(globalThis, { realQuit: app.quit.bind(app) })
    Object.assign(app, { quit: () => {}, relaunch: () => {} })
    Object.assign(shell, { openExternal: async () => {} })
    Object.assign(dialog, { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) })
    Object.assign(window, { close: () => {}, minimize: () => {}, maximize: () => {}, unmaximize: () => {} })
    window.setContentSize(1440, 900)
  })
}

type Perf = { begin(): void; end(quiet: number, cap: number): Promise<Sample>; controls(): Control[] }
const controls = () => page.evaluate(() => (window as unknown as { perf: Perf }).perf.controls())
const settle = (quiet = 120, cap = 3_000) => page.evaluate(([q, c]) => (window as unknown as { perf: Perf }).perf.end(q!, c!), [quiet, cap])
async function measure(act: () => Promise<unknown>, cap = 3_000): Promise<Sample> {
  await page.evaluate(() => (window as unknown as { perf: Perf }).perf.begin())
  await act()
  return settle(350, cap)
}
async function reload(): Promise<void> {
  await page.reload()
  await page.locator('.side-nav').waitFor()
  await page.evaluate(install)
}

const leaf = (id: string, content: PaneContent) => ({ type: 'leaf' as const, id, content })
const tab = (id: string, content: PaneContent) => ({ id, customTitle: null, pinned: false, activePaneId: id + '-pane', root: leaf(id + '-pane', content) })

/** Where the crawl starts from. Views and panels are reached from these by clicking. */
const SEEDS: Record<string, { tabs: (terminal: string[]) => WorktreeLayout['tabs']; panel?: UiState['rightSidebar']['view']; terminals?: number; keys?: string }> = {
  home: { tabs: () => [] },
  terminal: { terminals: 1, tabs: ([a]) => [tab('t1', { kind: 'terminal', terminalId: a! }), tab('t2', { kind: 'file', path: 'src/one.ts' })] },
  split: {
    terminals: 2,
    tabs: ([a, b]) => [{ id: 's', customTitle: null, pinned: false, activePaneId: 'left', root: { type: 'split', id: 'split', direction: 'row', ratio: 0.5, children: [leaf('left', { kind: 'terminal', terminalId: a! }), leaf('right', { kind: 'terminal', terminalId: b! })] } }]
  },
  file: { tabs: () => [tab('f', { kind: 'file', path: 'src/one.ts' })] },
  diff: { tabs: () => [tab('d', { kind: 'diff', path: 'src/one.ts', source: { type: 'unstaged' } })] },
  review: { tabs: () => [tab('r', { kind: 'review' })] },
  search: { tabs: () => [], panel: 'search' },
  git: { tabs: () => [], panel: 'git' },
  settings: { tabs: () => [], keys: 'Control+Comma' },
  inbox: { tabs: () => [], keys: 'Control+Shift+KeyI' },
  automations: { tabs: () => [], keys: 'Control+Shift+KeyU' },
  accounts: { tabs: () => [], keys: 'Control+Shift+KeyO' },
  stats: { tabs: () => [], keys: 'Control+Shift+KeyS' },
  palette: { tabs: () => [], keys: 'Control+KeyK' }
}

function dirty() {
  git(repo, 'checkout', '-q', '-f', 'main')
  git(repo, 'reset', '-q', '--hard', base?.head ?? 'HEAD')
  git(repo, 'clean', '-qfd')
  for (const name of ['one', 'two']) writeFileSync(join(repo, `src/${name}.ts`), Array.from({ length: 120 }, (_, i) => `export const ${name}${i} = ${i % 9 ? i : -i}`).join('\n') + '\n')
  writeFileSync(join(repo, 'src/new.ts'), 'export {}\n')
  git(repo, 'add', 'src/two.ts')
}
const statusOf = () => git(repo, 'status', '--porcelain') + git(repo, 'rev-parse', 'HEAD') + git(repo, 'branch', '--list')

/** Puts everything back as it was, through the contract, and loads the page again. */
async function place(seed: string): Promise<void> {
  const { tabs, panel, terminals = 0, keys } = SEEDS[seed]!
  if (statusOf() !== base.status) dirty()
  let projects = await call<Project[]>('projects', 'list')
  if (!projects.some((p) => p.path === base.projects[0]!.path)) {
    await call('projects', 'add', repo)
    projects = await call<Project[]>('projects', 'list')
  }
  const project = projects.find((p) => p.path === base.projects[0]!.path)!
  await call('projects', 'update', project.id, { name: 'demo', color: null, collapsed: false })
  for (const extra of projects) if (extra.id !== project.id) await call('projects', 'remove', extra.id)
  base.tree = project.worktrees.find((w) => w.isPrimary)!
  const second = project.worktrees.find((w) => w.name === 'second')
  base.second = second ?? (await call<Worktree>('worktrees', 'create', { projectId: project.id, name: 'second', branch: `second-${Date.now()}`, baseRef: null }))
  if (!second) base.status = statusOf()
  await call('settings', 'update', base.settings)
  const open = await call<TerminalInfo[]>('terminals', 'list')
  for (const t of open.slice(terminals)) await call('terminals', 'close', t.id)
  const kept = open.slice(0, terminals).filter((t) => t.worktreeId === base.tree.id)
  while (kept.length < terminals) kept.push(await call<TerminalInfo>('terminals', 'create', { worktreeId: base.tree.id, agentId: null, cols: 80, rows: 24 }))
  const list = tabs(kept.map((t) => t.id))
  await call('ui', 'save', { ...base.ui, activeWorktreeId: base.tree.id, rightSidebar: { ...base.ui.rightSidebar, open: true, view: panel ?? 'explorer' } })
  const layout = { tabs: list, activeTabId: list[0]?.id ?? null }
  await call('worktrees', 'saveLayout', base.tree.id, layout)
  await reload()
  // Leaving the page can write the layout it had.
  if (JSON.stringify((await call<WorktreeLayout>('worktrees', 'getLayout', base.tree.id)).tabs.map((t) => t.id)) !== JSON.stringify(list.map((t) => t.id))) {
    await call('worktrees', 'saveLayout', base.tree.id, layout)
    await reload()
  }
  await settle(200)
  if (keys) {
    await page.keyboard.press(keys)
    await page.locator('.view:not(.quiet), dialog.palette').first().waitFor()
    await settle(350)
  }
}

const click = (index: number) => page.locator(`[data-perf="${index}"]`).click({ timeout: 2_500 })
/** Follows the keys from the seed. The last one is what gets measured. */
async function follow(seed: string, path: string[]): Promise<{ sample: Sample; kind: string; after: Control[] } | string> {
  await place(seed)
  for (const [i, key] of path.entries()) {
    const target = (await controls()).find((c) => c.key === key)
    if (!target) return `not there again: ${key}`
    if (i < path.length - 1) {
      await click(target.index)
      await settle(300)
      continue
    }
    const sample = await measure(() => click(target.index))
    return { sample, kind: target.kind, after: await controls() }
  }
  return 'empty path'
}

function markdown(): string {
  const table = (head: string[], rows: (string | number)[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map((c) => String(c).replaceAll('|', '\\|')).join(' | ')} |`)].join('\n')
  const flat = (rows: Row[]) => rows.map((r) => ({ r, input: at(r.samples.map((s) => s.input), 0.5), worst: at(r.samples.map((s) => s.input), 1), settled: at(r.samples.map((s) => s.settled), 0.5), blocked: at(r.samples.map((s) => s.blocked), 0.5) }))
  const section = (rows: Row[]) => table(['Area', 'Control', 'Input p50', 'Input max', 'Settled p50', 'Blocked p50', 'Note'], flat(rows).sort((a, b) => b.input - a.input).map(({ r, ...v }) => [r.area, r.name, round(v.input), round(v.worst), round(v.settled), round(v.blocked), r.note ?? '']))
  return [
    `# Performance on ${process.platform} ${release()}`, '```json\n' + JSON.stringify(report.system) + '\n```', 'Times in ms. Input: until the next frame, below 16 shows as 0. Settled: until the page stops changing. Blocked: long tasks.',
    `## Scenarios`, table(['Scenario', 'Unit', 'n', 'p50', 'p95', 'max', 'Note'], report.scenarios.map((s) => [s.name, s.unit, s.n, s.p50, s.p95, s.max, s.note ?? ''])),
    `## Calls (${report.calls.length})`, table(['Call', 'n', 'p50', 'p95', 'max', 'Note'], [...report.calls].sort((a, b) => b.p50 - a.p50).map((s) => [s.name, s.n, s.p50, s.p95, s.max, s.note ?? ''])), `Not called: ${report.notCalled.join(', ')}`,
    `## Shortcuts (${report.shortcuts.length})`, section(report.shortcuts), `## Controls (${report.controls.length})`, section(report.controls),
    `## Not measured (${report.unreachable.length})`, table(['Area', 'Control', 'Why'], report.unreachable.map((u) => [u.area, u.name, u.why])), `## Errors (${report.problems.length})`, [...new Set(report.problems)].map((p) => '- ' + p.slice(0, 300)).join('\n')
  ].join('\n\n')
}

describe.runIf(process.env['HIVE_PERF'])('performance', () => {
  beforeAll(async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-perf-')))
    ;[home, repo, big] = [join(root, 'home'), join(root, 'demo'), join(root, 'big')]
    for (const folder of [home, repo, big]) mkdirSync(folder)
    for (const folder of [repo, big]) {
      git(folder, 'init', '-q', '-b', 'main')
      for (const [key, value] of [['user.name', 'Hive'], ['user.email', 'hive@example.com'], ['core.autocrlf', 'false'], ['gc.auto', '0']]) git(folder, 'config', key!, value!)
    }
    mkdirSync(join(repo, 'src'))
    for (const name of ['one', 'two']) writeFileSync(join(repo, `src/${name}.ts`), Array.from({ length: 120 }, (_, i) => `export const ${name}${i} = ${i}`).join('\n') + '\n')
    writeFileSync(join(repo, 'README.md'), '# Demo\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'First')

    if (parts && !parts.some((p) => p === 'calls' || p === 'causes' || p === 'repository')) return save()
    // A repository of a real size: 3,000 files, 200 of them changed, one of them with 20,000 lines.
    for (let folder = 0; folder < 60; folder++) {
      mkdirSync(join(big, `src/module-${folder}`), { recursive: true })
      for (let i = 0; i < 50; i++) writeFileSync(join(big, `src/module-${folder}/file-${i}.ts`), Array.from({ length: 60 }, (_, l) => `export const value_${folder}_${i}_${l} = compute(${l})`).join('\n') + '\n')
    }
    const long = (mark: number) => Array.from({ length: 20_000 }, (_, i) => `export function step${i}(input: number) { return input * ${i % 50 ? i : i + mark} }`).join('\n') + '\n'
    writeFileSync(join(big, 'src/long.ts'), long(0))
    git(big, 'add', '.')
    git(big, 'commit', '-q', '-m', 'First')
    for (let i = 0; i < 100; i++) git(big, 'commit', '-q', '--allow-empty', '-m', `Commit ${i}`)
    git(root, 'init', '-q', '--bare', '-b', 'main', 'origin.git')
    git(big, 'remote', 'add', 'origin', join(root, 'origin.git'))
    git(big, 'push', '-q', '-u', 'origin', 'main')
    for (let i = 0; i < 199; i++) writeFileSync(join(big, `src/module-${i % 60}/file-${Math.floor(i / 60)}.ts`), `changed ${i}\n`)
    writeFileSync(join(big, 'src/long.ts'), long(7))
    save()
  }, 300_000)

  afterAll(async () => {
    if (page) {
      for (const { id } of await call<TerminalInfo[]>('terminals', 'list').catch(() => [])) await call('terminals', 'close', id).catch(() => {})
      await page.screenshot({ path: join(out, 'end.png') }).catch(() => {})
    }
    report.problems = [...new Set(report.problems)]
    save()
    writeFileSync(join(out, 'report.md'), markdown())
    if (app) await quit()
    if (windows) {
      const name = socketPath(join(root, 'data')).split('\\').at(-1)
      execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | ? { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${name}*' } | % { Stop-Process -Force $_.ProcessId }`])
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }, 120_000)

  it('starts', async () => {
    const [paint, ready]: [number[], number[]] = [[], []]
    const times = !parts || parts.includes('start') ? 11 : 1
    for (let i = 0; i < times; i++) {
      await launch()
      const created = await app.evaluate(() => process.getCreationTime()!)
      const seen = await page.evaluate(() => ({ origin: performance.timeOrigin, paint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0, now: Date.now() }))
      paint.push(seen.origin + seen.paint - created)
      ready.push(seen.now - created)
      if (i < times - 1) await quit()
    }
    if (times > 1) {
    scenario('First start, process to first content', 'ms', paint.slice(0, 1))
    scenario('Later starts, process to first content', 'ms', paint.slice(1))
    scenario('Later starts, process to usable window', 'ms', ready.slice(1), 'includes a few ms of the test itself')
    }
    report.system.gpu = await app.evaluate(({ app }) => app.getGPUFeatureStatus())
    await hold()
    cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    // The numbers are only worth something at the size people use.
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeGreaterThan(1_000)
  }, 180_000)

  it('sets the scene', async () => {
    await call('settings', 'update', { general: { checkForUpdates: false, openIn: [], quickCommands: [{ id: 'q', name: 'Say hi', command: 'echo hi' }] }, notifications: { enabled: false } })
    const project = await call<Project>('projects', 'add', repo)
    const second = await call<Worktree>('worktrees', 'create', { projectId: project.id, name: 'second', branch: 'second', baseRef: null })
    base = { settings: await call('settings', 'get'), ui: { ...(await call<UiState>('ui', 'get')), zoom: 1 }, projects: [project], tree: project.worktrees[0]!, second, head: git(repo, 'rev-parse', 'HEAD').trim(), status: '' }
    dirty()
    base.status = statusOf()
    await place('home')
  }, 60_000)

  part('shortcuts')('presses every shortcut', async () => {
    const chord = (text: string) => text.split('+').map((part) => part === 'Mod' || part === 'Ctrl' ? 'Control' : /^[A-Z]$/.test(part) ? 'Key' + part : /^[0-9]$/.test(part) ? 'Digit' + part : part === 'Plus' ? 'Equal' : part).join('+')
    const seedOf = (id: ActionId) => {
      const { scope } = KEYBINDINGS[id]
      if (id === 'editor.nextChange' || id === 'editor.previousChange') return 'diff'
      return scope === 'editor' ? 'file' : scope === 'explorer' ? 'home' : id.includes('Pane') ? 'split' : 'terminal'
    }
    // Some do nothing without something to act on.
    const before: Partial<Record<ActionId, string[]>> = {
      'worktree.delete': ['Control+Shift+ArrowDown'], 'worktree.back': ['Control+Shift+ArrowDown'], 'worktree.forward': ['Control+Shift+ArrowDown', 'Control+Alt+ArrowLeft'],
      'tab.recent': ['Control+Shift+BracketRight', 'Control+Shift+BracketLeft'], 'terminal.copy': ['Control+Shift+KeyA'], 'editor.save': ['Space']
    }
    for (const seed of ['terminal', 'split', 'file', 'diff', 'home']) {
      for (const id of ACTION_IDS.filter((a, i) => seedOf(a) === seed && i % shards === shard)) {
        const keys = bindingsFor(id, windows ? 'win32' : 'linux')
        if (!keys.length) report.unreachable.push({ area: 'shortcut', name: id, why: 'has no default keys' })
        for (const key of keys) {
          const row: Row = { area: KEYBINDINGS[id].scope, name: `${id} (${key})`, samples: [] }
          for (let i = 0; i < REPEATS; i++) {
            await place(seed)
            if (seed === 'terminal' || seed === 'split') await page.locator('.xterm-helper-textarea').first().focus()
            else if (seed !== 'home') await page.locator('.cm-content').first().click()
            else await page.locator('.file-tree').getByText('README.md').first().click()
            if (id === 'tab.reopen') {
              await page.keyboard.press('Control+KeyW')
              await page.getByRole('button', { name: 'Close', exact: true }).last().click()
            }
            for (const keys of before[id] ?? []) {
              await settle(200)
              await page.keyboard.press(keys)
            }
            await settle(200)
            row.samples.push(await measure(() => page.keyboard.press(chord(key))))
          }
          if (!row.samples.some((s) => s.changed)) row.note = 'nothing changed in the page'
          report.shortcuts.push(row)
        }
      }
      save()
    }
  }, 1_500_000)

  // It presses everything, also what is about accounts, and an agent's CLI can find the login of whoever
  // runs this. So it only goes where there is none.
  it.runIf(process.env['CI'] && (!parts || parts.includes('controls')))('clicks every control', async () => {
    const until = Date.now() + CRAWL_MS
    const seen = new Set<string>()
    const queue: { seed: string; path: string[] }[] = []
    const add = (seed: string, path: string[], found: Control[]) => {
      for (const { key } of found) {
        if (seen.has(key)) continue
        seen.add(key)
        queue.push({ seed, path: [...path, key] })
      }
    }
    for (const seed of Object.keys(SEEDS)) {
      await place(seed)
      add(seed, [], await controls())
    }
    queue.splice(0, queue.length, ...queue.filter((_, i) => i % shards === shard))
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { seed, path } = next
      const name = path.at(-1)!
      if (Date.now() > until) {
        report.unreachable.push({ area: seed, name, why: 'out of time' })
        continue
      }
      const row: Row = { area: seed + (path.length > 1 ? ` (${path.length} clicks)` : ''), name, samples: [] }
      let why = ''
      for (let i = 0; i < REPEATS && !why; i++) {
        try {
          const result = await follow(seed, path)
          if (typeof result === 'string') why = result
          else {
            row.samples.push(result.sample)
            if (!i && path.length < 4) add(seed, path, result.after)
          }
        } catch (error) {
          why = String(error).split('\n')[0]!.slice(0, 160)
          // A page that stopped answering would fail everything after it.
          await reload().catch(() => {})
        }
      }
      if (row.samples.length) report.controls.push({ ...row, ...(why ? { note: why } : {}) })
      else report.unreachable.push({ area: row.area, name, why })
      if (report.controls.length % 10 === 0) save()
    }
    expect(report.controls.length).toBeGreaterThan(100 / shards)
  }, CRAWL_MS + 600_000)

  part('calls')('times every call', async () => {
    await place('home')
    const project = await call<Project>('projects', 'add', big)
    const w = project.worktrees[0]!.id
    const done = new Set<string>()
    async function time(method: string, n: number, args: (i: number) => unknown[] | Promise<unknown[]> = () => [], after?: (value: never, i: number) => unknown) {
      const [namespace, name] = method.split('.') as [string, string]
      const values: number[] = []
      let failed = ''
      for (let i = 0; i < n; i++) {
        const { ms, value, error } = await raw(namespace, name, await args(i))
        if (error) failed = error
        else values.push(ms)
        await after?.(value as never, i)
      }
      done.add(method)
      report.calls.push(stat(method, values, failed ? 'failed: ' + failed : undefined))
    }
    const file = 'src/module-1/file-0.ts'
    for (const method of ['system.info', 'ui.get', 'projects.list', 'terminals.list', 'agents.list', 'accounts.list', 'usage.list', 'stats.get', 'inbox.get', 'automations.list', 'updates.get', 'settings.get', 'pulls.list']) await time(method, 30)
    for (const method of ['system.fonts', 'system.wallpaper', 'agents.refresh', 'stats.refresh']) await time(method, 5)
    await time('system.writeClipboard', 20, (i) => ['copied ' + i])
    await time('system.readClipboard', 20)
    await time('ui.save', 20, () => [base.ui])
    await time('projects.update', 20, (i) => [project.id, { name: 'big ' + i }])
    await time('projects.reorder', 20, async () => [(await call<Project[]>('projects', 'list')).map((p) => p.id).reverse()])
    await time('settings.update', 20, (i) => [{ terminal: { fontSize: 12 + (i % 5) } }])
    await time('settings.reset', 10, () => ['terminal'])
    await time('worktrees.getLayout', 30, () => [w])
    await time('worktrees.saveLayout', 20, () => [w, { tabs: [], activeTabId: null }])

    await time('files.list', 30, (i) => [w, `src/module-${i}`])
    await time('files.read', 30, (i) => [w, `src/module-${i}/file-9.ts`])
    await time('files.read', 5, () => [w, 'src/long.ts'])
    report.calls.at(-1)!.note = '1.4 MB file'
    await time('files.find', 20, (i) => [w, 'mod' + i + 'file', 50])
    await time('files.search', 10, (i) => [w, { text: `value_${i}_1_`, regex: false, caseSensitive: false, limit: 500 }])
    await time('files.write', 20, (i) => [w, `made-${i}.txt`, 'text', null])
    await time('files.rename', 20, (i) => [w, `made-${i}.txt`, `moved-${i}.txt`])
    await time('files.createFolder', 10, (i) => [w, `folder-${i}`])
    await time('files.trash', 5, (i) => [w, `moved-${i}.txt`])

    await time('git.status', 15, () => [w])
    await time('git.diff', 15, (i) => [w, `src/module-${i}/file-0.ts`, { type: 'unstaged' }])
    await time('git.diff', 5, () => [w, 'src/long.ts', { type: 'unstaged' }])
    report.calls.at(-1)!.note = '1.4 MB file'
    await time('git.stage', 10, () => [w, [file]])
    await time('git.unstage', 10, () => [w, [file]])
    await time('git.discard', 5, (i) => [w, [`src/module-${i + 20}/file-0.ts`]])
    await time('git.commit', 5, async (i) => {
      await call('git', 'stage', w, [`src/module-${i + 30}/file-0.ts`])
      return [w, 'Timed ' + i, { amend: false }]
    })
    await time('git.branches', 15, () => [w])
    await time('git.createBranch', 5, (i) => [w, 'branch-' + i, null])
    await time('git.checkout', 5, () => [w, 'main'])
    await time('git.deleteBranch', 5, (i) => [w, 'branch-' + i, { force: true }])
    await time('git.log', 15, () => [w, { limit: 50, skip: 0 }])
    const [commit] = await call<GitCommit[]>('git', 'log', w, { limit: 1, skip: 0 })
    await time('git.commitFiles', 15, () => [w, commit!.hash])
    await time('git.fetch', 5, () => [w])
    git(big, 'stash', '-q')
    await time('git.pull', 5, () => [w])
    git(big, 'stash', 'pop', '-q')
    await time('git.push', 3, () => [w])

    await time('review.changes', 8, () => [w], (value: ReviewChanges) => expect(value.files.length).toBeGreaterThan(100))
    await time('review.get', 20, () => [w])
    await time('review.setBase', 10, () => [w, 'main'])
    await time('review.saveComment', 20, (i) => [w, { id: 'c' + i, path: file, side: 'after', startLine: 1, endLine: 1, quote: 'changed', text: 'Say why' }])
    await time('review.removeComments', 20, (i) => [w, ['c' + i]])

    await time('worktrees.create', 4, (i) => [{ projectId: project.id, name: 'made-' + i, branch: 'made-' + i, baseRef: null }])
    const made = (await call<Project[]>('projects', 'list')).find((p) => p.id === project.id)!.worktrees.filter((t) => !t.isPrimary)
    await time('worktrees.rename', 10, (i) => [made[0]!.id, 'renamed ' + i])
    await time('worktrees.remove', made.length, (i) => [made[i]!.id, { force: true }])

    const ids: string[] = []
    await time('terminals.create', 8, () => [{ worktreeId: w, agentId: null, cols: 80, rows: 24 }], (value: TerminalInfo) => ids.push(value.id))
    await wait(3_000)
    await time('terminals.attach', 8, (i) => [ids[i]])
    await time('terminals.write', 30, () => [ids[0], ' '])
    await time('terminals.ack', 30, () => [ids[0], 1])
    await time('terminals.resize', 20, (i) => [ids[0], 80 + i, 24])
    await time('terminals.rename', 20, (i) => [ids[0], 'name ' + i])
    await time('terminals.clear', 10, () => [ids[0]])
    await time('terminals.detach', 8, (i) => [ids[i]])
    await time('terminals.close', 8, (i) => [ids[i], { keep: true }])
    await time('terminals.reopen', 8, (i) => [ids[i]])
    for (const id of ids) await call('terminals', 'close', id)

    await time('activity.watch', 10)
    await time('activity.unwatch', 10)
    await time('openbot.watch', 10)
    await time('openbot.unwatch', 10)
    const automation: AutomationInput = { name: 'Timed', prompt: 'Nothing', agentId: 'claude', projectId: project.id, place: 'checkout', trigger: { kind: 'schedule', every: 'week', hour: 3, minute: 0, day: 0 }, enabled: false }
    const automations: string[] = []
    await time('automations.save', 10, () => [null, automation], (value: { id: string } | null) => value && automations.push(value.id))
    await time('automations.remove', automations.length, (i) => [automations[i]])
    await time('projects.remove', 1, () => [project.id])
    await time('projects.add', 5, () => [big], (value: Project, i) => i < 4 && call('projects', 'remove', value.id))
    report.notCalled = Object.entries(METHODS).flatMap(([namespace, methods]) => Object.keys(methods).map((m) => `${namespace}.${m}`)).filter((m) => !done.has(m))
    save()
  }, 900_000)

  part('terminals')('keeps up with terminals', async () => {
    await place('terminal')
    const inputs = (samples: Sample[]) => samples.map((s) => s.input)
    const settledOf = (samples: Sample[]) => samples.map((s) => s.settled)
    const terminal = (await call<TerminalInfo[]>('terminals', 'list'))[0]!.id
    /** Resolves in the page, with the time since the call, once the terminal has said `text`. */
    const says = (id: string, text: string) => page.evaluate(([id, text]) => new Promise<{ ms: number; bytes: number; gap: number }>((done, fail) => {
      const start = performance.now()
      let [tail, bytes, gap, frame, over] = ['', 0, 0, start, false]
      const look = () => {
        const now = performance.now()
        gap = Math.max(gap, now - frame)
        frame = now
        if (!over) requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
      const finish = (go: () => void) => { over = true; off(); go() }
      const off = (window as unknown as { hiveBridge: HiveBridge }).hiveBridge.on('terminal.data', (payload) => {
        const { terminalId, data } = payload as { terminalId: string; data: string }
        if (terminalId !== id) return
        bytes += data.length
        tail = (tail + data).slice(-4_000)
        if (tail.includes(text!)) finish(() => done({ ms: performance.now() - start, bytes, gap }))
      })
      setTimeout(() => !over && finish(() => fail(new Error('never said ' + text))), 90_000)
    }), [id, text] as const)

    await page.locator('.xterm-helper-textarea').focus()
    await wait(4_000)
    const echo = await page.evaluate((id) => {
      const state = { down: 0, times: [] as number[] }
      Object.assign(window, { echo: state })
      window.addEventListener('keydown', () => { state.down = performance.now() }, true)
      ;(window as unknown as { hiveBridge: HiveBridge }).hiveBridge.on('terminal.data', (payload) => {
        if ((payload as { terminalId: string }).terminalId !== id || !state.down) return
        state.times.push(performance.now() - state.down)
        state.down = 0
      })
    }, terminal).then(async () => {
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('KeyA')
        await wait(60)
      }
      return page.evaluate(() => (window as unknown as { echo: { times: number[] } }).echo.times)
    })
    scenario('Typing in a terminal, key to echo', 'ms', echo)
    await page.keyboard.press(windows ? 'Escape' : 'Control+KeyU')

    writeFileSync(join(home, 'flood.cjs'), `const line='\\x1b[32mok\\x1b[0m '+'x'.repeat(110)+'\\r\\n';let n=0;(function go(){while(n<100000){n++;if(!process.stdout.write(line))return process.stdout.once('drain',go)}process.stdout.write('flood-'+(40+2)+'\\r\\n')})()`)
    const flood = says(terminal, 'flood-42')
    await wait(200)
    await page.keyboard.type(`node "${join(home, 'flood.cjs')}"\n`)
    await wait(300)
    const during: Sample[] = []
    let over = false
    void flood.then(() => { over = true }, () => { over = true })
    while (!over && during.length < 20) during.push(await measure(() => page.keyboard.press('Control+KeyB'), 600))
    const flooded = await flood
    scenario('Output of 100,000 coloured lines', 'ms', [flooded.ms])
    scenario('Output speed', 'MB/s', [flooded.bytes / 1e6 / (flooded.ms / 1000)])
    if (during.length % 2) await page.keyboard.press('Control+KeyB')
    scenario('Longest gap between frames during output', 'ms', [flooded.gap])
    if (during.length) scenario('Toggle sidebar during output, input to frame', 'ms', inputs(during))

    // Again with nothing else going on, and with the terminal out of sight.
    for (const seen of [true, false]) {
      if (!seen) await page.keyboard.press('Control+Comma')
      await wait(1_500)
      const before = (await call<{ data: string }>('terminals', 'attach', terminal)).data.length
      const start = performance.now()
      await call('terminals', 'clear', terminal)
      await call('terminals', 'write', terminal, `node "${join(home, 'flood.cjs')}"; echo "all-$(${windows ? '50+2' : 'expr 50 + 2'})"\r`)
      if (!seen) await call('terminals', 'detach', terminal)
      const quiet = says(terminal, 'all-52')
      if (seen) await quiet
      else {
        void quiet.catch(() => {})
        // Nobody hears it, so its saved screen is what tells.
        await expect.poll(() => readdirSync(join(root, 'data'), { recursive: true, encoding: 'utf8' }).some((file) => file.includes(terminal) && file.endsWith('.json') && readFileSync(join(root, 'data', file), 'utf8').includes('all-52')), { timeout: 60_000, interval: 100 }).toBe(true)
      }
      scenario(`Output of 100,000 lines, ${seen ? 'only that' : 'out of sight, up to 3 s more'}`, 'ms', [performance.now() - start], String(before))
      if (!seen) await page.keyboard.press('Escape')
    }

    const starts: number[] = []
    for (let i = 0; i < 5; i++) {
      const start = performance.now()
      const { id } = await call<TerminalInfo>('terminals', 'create', { worktreeId: base.tree.id, agentId: null, cols: 80, rows: 24, command: `echo "up-$(${windows ? '40+2' : 'expr 40 + 2'})"` })
      await expect.poll(async () => (await call<{ data: string }>('terminals', 'attach', id)).data, { timeout: 40_000, interval: 25 }).toContain('up-42')
      starts.push(performance.now() - start)
      await call('terminals', 'close', id)
    }
    scenario('New shell until its first command answers', 'ms', starts)

    const opened = [terminal]
    while (opened.length < 10) opened.push((await call<TerminalInfo>('terminals', 'create', { worktreeId: base.tree.id, agentId: null, cols: 80, rows: 24 })).id)
    await call('worktrees', 'saveLayout', base.tree.id, { tabs: opened.map((id, i) => tab('t' + i, { kind: 'terminal', terminalId: id })), activeTabId: 't0' })
    await reload()
    await settle(500)
    const tabs: Sample[] = []
    for (let i = 0; i < 30; i++) tabs.push(await measure(() => page.keyboard.press('Control+Shift+BracketRight')))
    scenario('Switch between 10 terminal tabs, input to frame', 'ms', inputs(tabs))
    scenario('Switch between 10 terminal tabs, settled', 'ms', settledOf(tabs))
    const trees: Sample[] = []
    for (let i = 0; i < 20; i++) trees.push(await measure(() => page.keyboard.press('Control+Shift+ArrowDown')))
    scenario('Switch worktree, input to frame', 'ms', inputs(trees))
    scenario('Switch worktree, settled', 'ms', settledOf(trees))

    const memory = async (name: string) => {
      const processes = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ type: m.type, mb: m.memory.workingSetSize / 1024 })))
      scenario(name, 'MB', [processes.reduce((n, p) => n + p.mb, 0)], processes.map((p) => `${p.type} ${Math.round(p.mb)}`).join(', '))
    }
    await memory('Memory with 10 terminals')
    for (const { id } of await call<TerminalInfo[]>('terminals', 'list')) await call('terminals', 'close', id)

  }, 600_000)

  part('causes')('compares with the same without Hive', async () => {
    await place('home')
    const opened: number[] = []
    for (let i = 0; i < 8; i++) {
      const prompt = page.evaluate((mark) => new Promise<number>((done, fail) => {
        let [down, text] = [0, '']
        window.addEventListener('keydown', () => { down ||= performance.now() }, { capture: true, once: true })
        const off = (window as unknown as { hiveBridge: HiveBridge }).hiveBridge.on('terminal.data', (payload) => {
          text += (payload as { data: string }).data
          if (!text.includes(mark)) return
          off()
          done(performance.now() - down)
        })
        setTimeout(() => fail(new Error('no prompt: ' + JSON.stringify(text.slice(0, 300)))), 20_000)
      }), windows ? 'PS ' : '$')
      // The key must not get there before what waits for it.
      await page.evaluate(() => 0)
      await page.keyboard.press('Control+KeyT')
      opened.push(await prompt)
    }
    scenario('Ctrl+T until the prompt', 'ms', opened, opened.map(Math.round).join(', '))
    for (const { id } of await call<TerminalInfo[]>('terminals', 'list')) await call('terminals', 'close', id)

    const { file, args } = shellCommand('', '/bin/bash', process.env as Record<string, string>)
    const env = { ...cleanEnv(), HOME: home, USERPROFILE: home }
    /** The same console and shell, with nothing of Hive around it. */
    const bare = (program: string, list: string[], until: string, options: { dll: boolean; answer: boolean }) => new Promise<{ ms: number; bytes: number; start: string }>((done, fail) => {
      const start = performance.now()
      let [tail, bytes, first] = ['', 0, '']
      const pty = openPty(program, list, { name: 'xterm-256color', cols: 120, rows: 40, cwd: repo, env, ...(windows ? { useConptyDll: options.dll } : {}) })
      const limit = setTimeout(() => { pty.kill(); fail(new Error('never said ' + until + ': ' + JSON.stringify(first))) }, 60_000)
      pty.onData((data) => {
        bytes += data.length
        first = (first + data).slice(0, 200)
        if (options.answer && data.includes('\x1b[c')) pty.write('\x1b[?1;2c')
        tail = (tail + data).slice(-4_000)
        if (!tail.includes(until)) return
        clearTimeout(limit)
        done({ ms: performance.now() - start, bytes, start: first })
        until = '\0never'
        try { pty.kill() } catch { /* It ended. */ }
      })
    })
    for (const [name, options] of [['answered', { dll: true, answer: true }], ['unanswered', { dll: true, answer: false }], ['console of the system', { dll: false, answer: true }]] as const) {
      const times: number[] = []
      let start = ''
      for (let i = 0; i < 4; i++) {
        const seen = await bare(file, args, windows ? 'PS ' : '$', options)
        times.push(seen.ms)
        start = seen.start
      }
      scenario(`Without Hive: shell until the prompt, ${name}`, 'ms', times, JSON.stringify(start.slice(0, 80)))
      writeFileSync(join(home, 'flood.cjs'), `const line='\\x1b[32mok\\x1b[0m '+'x'.repeat(110)+'\\r\\n';let n=0;(function go(){while(n<100000){n++;if(!process.stdout.write(line))return process.stdout.once('drain',go)}process.stdout.write('flood-'+(40+2)+'\\r\\n')})()`)
      const flood = await bare(process.execPath, [join(home, 'flood.cjs')], 'flood-42', options)
      scenario(`Without Hive: output of 100,000 lines, ${name}`, 'ms', [flood.ms], `${(flood.bytes / 1e6).toFixed(1)} MB`)
    }
    const added: number[] = []
    const quick: number[] = []
    // By turns, so neither gets a warmer disk.
    for (let i = 0; i < 12; i++) {
      const start = performance.now()
      git(big, ...(i % 2 ? ['-c', 'checkout.workers=0'] : []), 'worktree', 'add', '-q', '-b', 'bare-' + i, join(root, 'bare-' + i))
      ;(i % 2 ? quick : added).push(performance.now() - start)
    }
    scenario('Without Hive: git worktree add, 3,000 files', 'ms', added)
    scenario('Without Hive: git worktree add with a worker for each core', 'ms', quick)
    // The process that holds the terminals, with a window that confirms at once and with none.
    for (const watched of [true, false]) {
      const inspector = new Inspector()
      inspector.connect()
      const ask = (method: string) => new Promise<{ profile?: object }>((done, fail) => inspector.post(method, (error: Error | null, result?: object) => (error ? fail(error) : done(result ?? {}))))
      await ask('Profiler.enable')
      await ask('Profiler.start')
      const start = performance.now()
      let [chunks, tail] = [0, '']
      await new Promise<void>((done) => {
        const session: Session = new Session({ id: 'flood', file: process.execPath, args: [join(home, 'flood.cjs')], cwd: repo, env, cols: 120, rows: 40, scrollback: 5_000 }, (event) => {
          if (event.event === 'data') {
            chunks++
            tail = (tail + event.data).slice(-200)
            setImmediate(() => session.ack(event.seq))
          }
          if (event.event === 'exit') done()
        })
        if (watched) void session.attach()
      })
      scenario(`Terminal process alone: output of 100,000 lines, ${watched ? 'watched' : 'nobody watching'}`, 'ms', [performance.now() - start], `${chunks} chunks`)
      const { profile } = await ask('Profiler.stop')
      writeFileSync(join(out, `host-${watched}.cpuprofile`), JSON.stringify(profile))
      inspector.disconnect()
    }
    const spawned: number[] = []
    for (let i = 0; i < 20; i++) {
      const start = performance.now()
      git(big, '--version')
      spawned.push(performance.now() - start)
    }
    scenario('Without Hive: git --version', 'ms', spawned)
  }, 600_000)

  part('repository')('works with a big repository', async () => {
    const inputs = (samples: Sample[]) => samples.map((s) => s.input)
    const settledOf = (samples: Sample[]) => samples.map((s) => s.settled)
    await place('home')
    const project = await call<Project>('projects', 'add', big)
    const w = project.worktrees[0]!.id
    const views: [string, WorktreeLayout['tabs'], UiState['rightSidebar']['view']][] = [
      ['Open 200 changed files in source control', [], 'git'],
      ['Open the review of 200 files', [tab('r', { kind: 'review' })], 'explorer'],
      ['Open a file of 20,000 lines', [tab('f', { kind: 'file', path: 'src/long.ts' })], 'explorer'],
      ['Open the diff of a file of 20,000 lines', [tab('d', { kind: 'diff', path: 'src/long.ts', source: { type: 'unstaged' } })], 'explorer']
    ]
    for (const [name, list, view] of views) {
      const samples: Sample[] = []
      for (let i = 0; i < 4; i++) {
        await call('ui', 'save', { ...base.ui, activeWorktreeId: base.tree.id, rightSidebar: { ...base.ui.rightSidebar, open: true, view } })
        await call('worktrees', 'saveLayout', w, { tabs: list, activeTabId: list[0]?.id ?? null })
        await reload()
        await settle(300)
        samples.push(await measure(async () => {
          await page.locator('.tree-select', { hasText: 'big' }).first().click()
          await wait(400)
        }, 12_000))
      }
      scenario(name + ', settled', 'ms', settledOf(samples))
      scenario(name + ', main thread blocked', 'ms', samples.map((s) => s.blocked))
    }
    await page.keyboard.press('Control+KeyP')
    await page.locator('dialog.palette').waitFor()
    const typed: Sample[] = []
    for (const key of 'module42file7') typed.push(await measure(() => page.keyboard.press(key)))
    scenario('Go to file among 3,000, key to frame', 'ms', inputs(typed))
    scenario('Go to file among 3,000, key to results', 'ms', settledOf(typed))
    await page.keyboard.press('Escape')
  }, 900_000)

  part('leaks')('gives back what it takes', async () => {
    await place('home')
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage')
      const { metrics } = await cdp.send('Performance.getMetrics')
      const of = (name: string) => metrics.find((m) => m.name === name)?.value ?? 0
      return { mb: of('JSHeapUsedSize') / 2 ** 20, nodes: of('Nodes'), listeners: of('JSEventListeners') }
    }
    const round = async () => {
      await page.keyboard.press('Control+KeyT')
      await page.locator('.xterm').waitFor()
      await page.keyboard.press('Control+KeyW')
      await page.getByRole('button', { name: 'Close', exact: true }).last().click()
      await page.locator('.xterm').waitFor({ state: 'detached' })
      for (const keys of ['Control+Comma', 'Control+Shift+KeyI', 'Control+Shift+KeyS', 'Control+Shift+KeyS']) {
        await page.keyboard.press(keys)
        await settle(60, 1_000)
      }
    }
    for (let i = 0; i < 5; i++) await round()
    const before = await heap()
    for (let i = 0; i < 20; i++) await round()
    const after = await heap()
    scenario('Heap growth after 20 rounds of tabs and views', 'MB', [after.mb - before.mb], `${before.mb.toFixed(1)} to ${after.mb.toFixed(1)}`)
    scenario('DOM nodes growth after 20 rounds', 'nodes', [after.nodes - before.nodes])
    scenario('Listeners growth after 20 rounds', 'listeners', [after.listeners - before.listeners])

    await place('home')
    await app.evaluate(({ app }) => void app.getAppMetrics())
    await wait(15_000)
    const idle = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ type: m.type, cpu: m.cpu.percentCPUUsage })))
    scenario('CPU while idle, 15 s', '%', [idle.reduce((n, p) => n + p.cpu, 0)], idle.map((p) => `${p.type} ${p.cpu.toFixed(2)}`).join(', '))
    expect(existsSync(join(out, 'results.json'))).toBe(true)
  }, 600_000)
})
