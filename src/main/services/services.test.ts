import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type HiveEvents } from '@shared/contract'
import { serve } from '../../pty-host/server'
import { Agents } from './agents'
import { createEvents } from './events'
import { countStatus, parseWorktrees, sumNumstat } from './git'
import { detachedCommand, HostClient, socketPath } from './host-client'
import { JsonFile } from './json-file'
import { Projects } from './projects'
import { cleanEnv, readShellEnv } from './shell-env'
import { parseState } from './state'
import { cleanTitle, shellTitle, Terminals } from './terminals'

let dir: string
const cleanup: (() => void)[] = []
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'hive-test-')))
  vi.stubEnv('XDG_RUNTIME_DIR', dir)
  vi.stubEnv('SHELL', '/bin/sh')
})
afterEach(() => {
  for (const undo of cleanup.splice(0)) undo()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' })
function repo(name = 'shop'): string {
  const path = join(dir, name)
  mkdirSync(path)
  sh(path, 'init', '-q', '-b', 'main')
  writeFileSync(join(path, 'a.txt'), 'one\ntwo\n')
  sh(path, 'add', '.')
  sh(path, 'commit', '-qm', 'first')
  return path
}

/** A whole backend on temporary files. Calling it twice on the same folder is an app restart. */
async function start() {
  const dataDir = join(dir, 'data')
  const store = new JsonFile(join(dataDir, 'state.json'), parseState)
  const { emit, on } = createEvents()
  const env = Promise.resolve(cleanEnv(process.env))
  const settings = () => DEFAULT_SETTINGS
  let terminals!: Terminals
  const host = new HostClient({
    dataDir, entry: import.meta.filename,
    onEvent: (e) => terminals.onHostEvent(e), onLost: () => terminals.onHostLost()
  })
  const projects = new Projects({ store, env, settings, emit, closeTerminals: (ids) => terminals.closeFor(ids) })
  terminals = new Terminals({
    store, env, settings, emit, host, worktree: (id) => projects.worktree(id), agents: new Agents({ env, settings, emit })
  })
  await terminals.restore()
  await projects.refresh()
  const stop = () => {
    host.disconnect()
    store.flush()
  }
  cleanup.push(stop)
  return { store, on, projects, terminals, stop }
}
const startHost = () => serve({ path: socketPath(join(dir, 'data')), build: String(statSync(import.meta.filename).mtimeMs), idleMs: 60_000, exit: () => {} })

function collect(on: ReturnType<typeof createEvents>['on']) {
  const events: HiveEvents['terminal.data'][] = []
  on('terminal.data', (event) => events.push(event))
  return { events, text: () => events.map((e) => e.data).join('') }
}

describe('terminals on a real PTY', () => {
  it('keeps the process and screen across an app restart', async () => {
    await startHost()
    const first = await start()
    const project = await first.projects.projectsApi.add(repo())
    const { id } = await first.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 90, rows: 20, agentId: null, command: 'KEPT=yes; echo ready-$KEPT; pwd' })
    const out = collect(first.on)
    const snap = await first.terminals.api.attach(id)
    await vi.waitFor(() => expect(snap.data + out.text()).toContain('ready-yes'), 4000)
    await vi.waitFor(() => expect(snap.data + out.text()).toContain(project.path), 4000)
    first.stop()

    const second = await start()
    expect(await second.terminals.api.list()).toMatchObject([{ id, cols: 90, rows: 20, exitCode: null }])
    const again = collect(second.on)
    const restored = await second.terminals.api.attach(id)
    expect(restored.data).toContain('ready-yes')
    await second.terminals.api.write(id, 'echo still-$KEPT\r')
    await vi.waitFor(() => expect(again.text()).toContain('still-yes'), 4000)
    expect(again.events[0]!.seq).toBe(restored.seq + 1)
    await second.terminals.api.close(id)
    expect(await second.terminals.api.list()).toEqual([])
  })

  it('loses and repeats nothing when attaching in the middle of a flood', async () => {
    await startHost()
    const app = await start()
    const project = await app.projects.projectsApi.add(repo())
    const { id } = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 80, rows: 24, agentId: null, command: 'i=0; while [ $i -lt 4000 ]; do i=$((i+1)); echo "n$i."; done' })
    const out = collect(app.on)
    await new Promise((r) => setTimeout(r, 180))
    const snap = await app.terminals.api.attach(id)
    await vi.waitFor(() => expect(snap.data + out.text()).toContain('n4000.'), 8000)
    const later = out.events.filter((e) => e.seq > snap.seq)
    expect(later.map((e) => e.seq)).toEqual(later.map((_, i) => snap.seq + 1 + i))
    const numbers = [...(snap.data + later.map((e) => e.data).join('')).matchAll(/n(\d+)\./g)].map((m) => Number(m[1]))
    expect(numbers).toEqual(Array.from({ length: 4000 }, (_, i) => i + 1))
    await app.terminals.api.close(id)
  })

  it('pauses a process whose output is not confirmed, and resumes it', async () => {
    await startHost()
    const app = await start()
    const project = await app.projects.projectsApi.add(repo())
    const { id } = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 80, rows: 24, agentId: null })
    const out = collect(app.on)
    await app.terminals.api.attach(id)
    await app.terminals.api.write(id, 'yes 0123456789012345678901234567890123456789 | head -c 6000000; echo all-done\r')
    let size = -1
    await vi.waitFor(() => {
      const before = size
      size = out.text().length
      expect(size).toBe(before)
      expect(size).toBeGreaterThan(900_000)
    }, { timeout: 8000, interval: 300 })
    expect(size).toBeLessThan(3_000_000)
    const pump = setInterval(() => void app.terminals.api.ack(id, out.events.at(-1)!.seq), 5)
    await vi.waitFor(() => expect(out.text().slice(-400)).toContain('all-done\r\n'), { timeout: 15_000, interval: 100 })
    clearInterval(pump)
    await app.terminals.api.close(id)
  }, 30_000)

  it('closes a shell that exits and ends background children on close', async () => {
    await startHost()
    const app = await start()
    const project = await app.projects.projectsApi.add(repo())
    const worktreeId = project.worktrees[0]!.id
    const closed = vi.fn()
    app.on('terminal.closed', closed)
    const done = await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: null, command: 'exit 3' })
    await vi.waitFor(() => expect(closed).toHaveBeenCalledWith({ terminalId: done.id }), 4000)
    expect(await app.terminals.api.list()).toEqual([])
    const busy = await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: null, command: `sh -c 'echo $$ > ${dir}/pid; exec sleep 300'` })
    await vi.waitFor(() => expect(readFileSync(join(dir, 'pid'), 'utf8')).toMatch(/\d+\n/), 4000)
    const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'))
    await app.terminals.api.close(busy.id)
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 4000)
  })

  it('starts a saved terminal again when it is shown after the host is gone', async () => {
    await startHost()
    const path = repo()
    const worktree = { id: 't-old', worktreeId: 'w', cwd: path, agentId: null, title: 'Server', renamed: true, cols: 80, rows: 24 }
    mkdirSync(join(dir, 'data'))
    writeFileSync(join(dir, 'data', 'state.json'), JSON.stringify({ terminals: [worktree, { broken: true }] }))
    const app = await start()
    expect(await app.terminals.api.list()).toMatchObject([{ id: 't-old', title: 'Server', exitCode: null }])
    await app.terminals.api.attach('t-old')
    const out = collect(app.on)
    await app.terminals.api.write('t-old', 'echo back-$((40+2))\r')
    await vi.waitFor(() => expect(out.text()).toContain('back-42'), 4000)
    await app.terminals.api.close('t-old')
  })
})

describe('projects', () => {
  it('reads worktrees, branches and counts, and adds a linked worktree as its main project', async () => {
    await startHost()
    const path = repo()
    sh(path, 'worktree', 'add', '-q', '-b', 'side', join(dir, 'side'))
    writeFileSync(join(path, 'a.txt'), 'one\nTWO\nthree\n')
    writeFileSync(join(path, 'new file.txt'), 'x')
    const { projects } = await start()
    const project = await projects.projectsApi.add(join(dir, 'side'))
    expect(project).toMatchObject({ name: 'shop', path, isGitRepo: true })
    expect(project.worktrees).toMatchObject([
      { name: 'shop', branch: 'main', isPrimary: true, changes: { files: 2, additions: 2, deletions: 1 } },
      { name: 'side', branch: 'side', isPrimary: false, changes: { files: 0 } }
    ])
    expect((await projects.projectsApi.add(path)).id).toBe(project.id)
  })
  it('treats a folder inside a repository as a plain folder', async () => {
    await startHost()
    const path = repo()
    mkdirSync(join(path, 'docs'))
    const { projects } = await start()
    const project = await projects.projectsApi.add(join(path, 'docs'))
    expect(project).toMatchObject({ isGitRepo: false, worktrees: [{ branch: null, changes: null }] })
    await expect(projects.projectsApi.add(join(path, 'a.txt'))).rejects.toMatchObject({ code: 'not-found' })
  })
  it('creates a worktree, protects changes, and removes it but keeps the branch', async () => {
    await startHost()
    const path = repo()
    const { projects, terminals } = await start()
    const { id: projectId } = await projects.projectsApi.add(path)
    const api = projects.worktreesApi
    const created = await api.create({ projectId, name: 'tax', branch: 'fix/tax', baseRef: null })
    expect(created).toMatchObject({ name: 'tax', branch: 'fix/tax', path: join(dir, '.hive-worktrees', 'shop', 'tax') })
    await expect(api.create({ projectId, name: 'tax2', branch: 'fix/tax', baseRef: null })).rejects.toMatchObject({ code: 'conflict' })
    for (const bad of [{ name: '../x', branch: 'b' }, { name: 'x', branch: '-D' }, { name: 'x', branch: 'a..b' }]) {
      await expect(api.create({ projectId, ...bad, baseRef: null })).rejects.toMatchObject({ code: 'invalid' })
    }
    await terminals.api.create({ worktreeId: created.id, cols: 80, rows: 24, agentId: null })
    writeFileSync(join(created.path, 'wip.txt'), 'x')
    await expect(api.remove(created.id, { force: false })).rejects.toMatchObject({ code: 'dirty' })
    expect(await terminals.api.list()).toHaveLength(1)
    await api.remove(created.id, { force: true })
    expect(existsSync(created.path)).toBe(false)
    expect(await terminals.api.list()).toEqual([])
    expect(sh(path, 'branch', '--list', 'fix/tax')).toContain('fix/tax')
    await expect(api.remove(projects.list()[0]!.worktrees[0]!.id, { force: true })).rejects.toMatchObject({ code: 'invalid' })
  })
  it('remembers names and layouts, and forgets them with the project without touching files', async () => {
    await startHost()
    const path = repo()
    const first = await start()
    const { id, worktrees } = await first.projects.projectsApi.add(path)
    const tree = worktrees[0]!.id
    await first.projects.worktreesApi.rename(tree, 'Storefront')
    await first.projects.worktreesApi.saveLayout(tree, { tabs: [], activeTabId: 'x' })
    await expect(first.projects.worktreesApi.saveLayout(tree, { tabs: [{}] } as never)).rejects.toMatchObject({ code: 'invalid' })
    first.stop()
    const second = await start()
    expect(second.projects.list()[0]!.worktrees[0]!.name).toBe('Storefront')
    expect((await second.projects.worktreesApi.getLayout(tree)).activeTabId).toBe('x')
    await second.projects.projectsApi.remove(id)
    expect(second.store.value).toMatchObject({ projects: [], layouts: {}, worktreeNames: {} })
    expect(existsSync(join(path, 'a.txt'))).toBe(true)
  })
})

it.runIf(process.platform === 'linux')('starts the host without the descriptors of the app', () => {
  // Descriptors 3 and 12 stand for what Chromium leaks: one and two digits.
  const list = (file: string, args: string[]) =>
    execFileSync('bash', ['-c', 'exec 3</etc/passwd 12</etc/passwd; "$@"', 'x', file, ...args], { encoding: 'utf8' })
  const ls: [string, string[]] = ['/bin/sh', ['-c', 'ls -l /proc/$$/fd']]
  expect(list(...ls).match(/passwd/g)).toHaveLength(2)
  expect(list(...detachedCommand(...ls))).not.toContain('passwd')
})

describe('parsing and files', () => {
  it('parses git output', () => {
    const z = (...blocks: string[][]) => blocks.map((b) => `${b.join('\0')}\0\0`).join('')
    expect(parseWorktrees(z(['worktree /a b', 'HEAD 1', 'branch refs/heads/feat/x'], ['worktree /c', 'HEAD 1', 'detached'], ['worktree /d', 'HEAD 1', 'prunable gone'], ['worktree /e', 'bare'])))
      .toEqual([{ path: '/a b', branch: 'feat/x' }, { path: '/c', branch: null }])
    expect(countStatus('R  new\0old\0?? x\0 M y\0')).toBe(3)
    expect(sumNumstat('3\t1\ta\n-\t-\tb.png\n2\t0\tc\n')).toEqual({ additions: 5, deletions: 1 })
  })
  it('drops spinners from agent titles', () => {
    expect(cleanTitle('✳ Fix the cart')).toBe('Fix the cart')
    expect(cleanTitle('⠂ Arreglar ñandú')).toBe('Arreglar ñandú')
    expect(cleanTitle('~/code')).toBe('~/code')
    expect(['me@pc:~/code/shop', 'me@pc: /', 'me@pc:~', 'npm run dev'].map(shellTitle)).toEqual(['shop', '/', '~', 'npm run dev'])
  })
  it('sets a corrupt file aside and writes atomically', () => {
    const path = join(dir, 's.json')
    writeFileSync(path, '{ nope')
    const file = new JsonFile(path, (raw) => (raw as { n: number } | undefined) ?? { n: 0 })
    expect(file.value).toEqual({ n: 0 })
    file.set({ n: 2 })
    file.flush()
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ n: 2 })
    expect(readdirSync(dir).sort()).toEqual(['s.json', 's.json.corrupt'])
  })
  it('reads PATH from the shell and hides where Hive was started from', async () => {
    vi.stubEnv('CLAUDECODE', '1')
    vi.stubEnv('ORCA_PANE', 'x')
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
    const env = await readShellEnv('/bin/sh')
    expect(env['PATH']).toBeTruthy()
    expect(Object.keys(env).filter((k) => /CLAUDECODE|ORCA|ELECTRON/.test(k))).toEqual([])
  })
})
