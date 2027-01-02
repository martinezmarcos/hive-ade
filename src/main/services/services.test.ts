import type { Accounts } from './accounts/accounts'
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type AgentState, type HiveEvents, type Settings } from '@shared/contract'
import { serve } from '../../pty-host/server'
import { share } from './accounts/share'
import { splitCommandLine } from './activity/windows-processes'
import { Agents } from './agents'
import { runCommand } from './command'
import { listFonts } from './desktop'
import { createEvents } from './events'
import { countStatus, parseWorktrees, sumNumstat } from './git'
import { buildId, detachedCommand, HostClient, socketPath } from './host-client'
import { JsonFile } from './json-file'
import { Projects } from './projects'
import { cleanEnv, readShellEnv } from './shell-env'
import { parseClosed, parseState } from './state'
import { cleanTitle, shellTitle, Terminals } from './terminals'

const windows = process.platform === 'win32'
let dir: string
const cleanup: (() => void)[] = []
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-test-')))
  vi.stubEnv('XDG_RUNTIME_DIR', dir)
  vi.stubEnv('SHELL', '/bin/sh')
})
afterEach(() => {
  for (const undo of cleanup.splice(0)) undo()
  vi.unstubAllEnvs()
  // A process that is ending may still write there.
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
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
async function start({ keepMs, typedMs, accounts, commands = {}, calledAs = [] }: { calledAs?: string[]; keepMs?: number; typedMs?: number; accounts?: Pick<Accounts, 'forShell' | 'accountAt' | 'forAgent' | 'prefix'>; commands?: Partial<Record<'codex' | 'opencode', string>> } = {}) {
  const dataDir = join(dir, 'data')
  const store = new JsonFile(join(dataDir, 'state.json'), parseState)
  const closedStore = new JsonFile(join(dataDir, 'closed.json'), parseClosed)
  const { emit, on } = createEvents()
  const env = Promise.resolve(cleanEnv(process.env))
  const agents = { ...DEFAULT_SETTINGS.agents }
  for (const [id, command] of Object.entries(commands) as ['codex' | 'opencode', string][]) agents[id] = { ...agents[id], command, permissions: 'full-access', calledAs }
  const all: Settings = { ...DEFAULT_SETTINGS, agents }
  const settings = () => all
  let terminals!: Terminals
  const host = new HostClient({
    dataDir, entry: import.meta.filename,
    onEvent: (e) => terminals.onHostEvent(e), onLost: () => terminals.onHostLost()
  })
  const projects = new Projects({ store, env, settings, emit, closeTerminals: (ids) => terminals.closeFor(ids),
    runSetup: async (worktreeId, command) => (await terminals.api.create({ worktreeId, agentId: null, cols: 80, rows: 24, command })).id })
  terminals = new Terminals({
    store, closedStore, screens: join(dataDir, 'screens'), env, settings, emit, host, worktree: (id) => projects.worktree(id), agents: new Agents({ env, settings, emit, ...(accounts ? { account: accounts.forAgent } : {}) }),
    ...(accounts ? { accounts } : {}), ...(keepMs === undefined ? {} : { keepMs }), ...(typedMs === undefined ? {} : { typedMs })
  })
  await terminals.restore()
  await projects.refresh()
  const stop = () => {
    terminals.dispose()
    closedStore.flush()
    host.disconnect()
    store.flush()
  }
  cleanup.push(stop)
  return { store, closedStore, on, projects, terminals, stop }
}
const startHost = () => serve({ path: socketPath(join(dir, 'data')), build: buildId(import.meta.filename), idleMs: 60_000, exit: () => {} })

function collect(on: ReturnType<typeof createEvents>['on']) {
  const events: HiveEvents['terminal.data'][] = []
  on('terminal.data', (event) => events.push(event))
  return { events, text: () => events.map((e) => e.data).join('') }
}

describe.skipIf(windows)('terminals on a real PTY', () => {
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

/** Stands in for an agent: says what it was started with, and reports whatever state is typed into it. */
function fakeAgent(name: string, version: string, before = ''): string {
  const path = join(dir, name)
  writeFileSync(path, `#!/bin/bash
[ "$1" = --version ] && { echo ${version}; exit; }
echo "$@" >> ${path}.args
${before}
stty -echo
printf '\\033]7501;?\\033\\\\'; IFS= read -r -d '\\' answer; printf '%s' "$answer" | tr -d '\\033' > ${path}.answer
while read -r line; do printf '\\033]7501;%s\\033\\\\' "$line"; done
`)
  chmodSync(path, 0o755)
  return path
}
const startedWith = (path: string) => readFileSync(`${path}.args`, 'utf8').trim().split('\n')

it.runIf(windows)('goes on with the Claude typed into a Windows shell after an update ended it', async () => {
  const id = '0a1b2c3d-0000-4000-8000-000000000003'
  const path = repo()
  const home = join(dir, 'claude home')
  const projects = join(home, 'projects', path.replace(/[^a-zA-Z0-9]/g, '-'))
  for (const folder of [join(home, 'sessions'), projects, join(dir, 'bin')]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(projects, id + '.jsonl'), '{}\n')
  // Node under another name, because only a real program has that name among the processes.
  const claude = join(dir, 'bin', 'claude.exe')
  copyFileSync(process.execPath, claude)
  const script = join(dir, 'claude.cjs')
  const session = JSON.stringify({ sessionId: id, cwd: path })
  writeFileSync(script, `require('fs').writeFileSync(require('path').join(process.env.CLAUDE_CONFIG_DIR, 'sessions', process.pid + '.json'), ${JSON.stringify(session)}); process.stdin.once('data', () => process.exit())`)
  vi.stubEnv('CLAUDE_CONFIG_DIR', home)
  // Or the last part would open the real one.
  vi.stubEnv('PATH', `${join(dir, 'bin')};${process.env['PATH']}`)
  await startHost()
  const app = await start({ typedMs: 50 })
  const project = await app.projects.projectsApi.add(path)
  const shell = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 200, rows: 24, agentId: null })
  await app.terminals.api.attach(shell.id)
  const run = `& '${claude}' '${script}' -c --model 'opus[1m]' --dangerously-skip-permissions 'a private message'\r`
  await app.terminals.api.write(shell.id, run)
  const kept = () => app.store.value.terminals[0]?.typed
  const command = `claude --resume ${id} --model "opus[1m]" --dangerously-skip-permissions`
  await vi.waitFor(() => expect(kept()).toBe(command), 15_000)
  // Once the user leaves it, there is nothing to go on with.
  await app.terminals.api.write(shell.id, '\r')
  await vi.waitFor(() => expect(kept()).toBeNull(), 10_000)
  await app.terminals.api.write(shell.id, run)
  await vi.waitFor(() => expect(kept()).toBe(command), 10_000)
  app.stop()

  // The installer ends the host, and what runs in it.
  const installer = new HostClient({ dataDir: join(dir, 'data'), entry: import.meta.filename, onEvent: () => {}, onLost: () => {} })
  await installer.ensure()
  await installer.call('kill', { id: shell.id })
  installer.disconnect()

  const second = await start({ typedMs: 60_000 })
  const out = collect(second.on)
  const { data } = await second.terminals.api.attach(shell.id)
  await vi.waitFor(() => expect((data + out.text()).replace(/\x1b\[[\d;?]*[a-z]/gi, '')).toContain(command), 15_000)
  await second.terminals.api.close(shell.id)
}, 60_000)

it('splits a command line as Windows programs do', () => {
  expect(splitCommandLine(String.raw`"C:\Program Files\claude.exe" -c  --model "opus[1m]" "a \"b\" c" d\\e "f\\" ""`)).toEqual([
    'C:\\Program Files\\claude.exe', '-c', '--model', 'opus[1m]', 'a "b" c', 'd\\\\e', 'f\\', ''
  ])
})

it('keeps what was saved when it meets a host that is going away', async () => {
  const path = socketPath(join(dir, 'data'))
  if (!windows) mkdirSync(join(path, '..'), { recursive: true })
  mkdirSync(join(dir, 'data'))
  const saved = { id: 't-old', worktreeId: 'w', cwd: dir, agentId: null, title: 'Server', renamed: true, cols: 80, rows: 24 }
  writeFileSync(join(dir, 'data', 'state.json'), JSON.stringify({ terminals: [saved] }))
  const dying = createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', () => {
      socket.destroy()
      dying.close(() => void startHost())
    })
  })
  await new Promise<void>((ready) => dying.listen(path, ready))
  const app = await start()
  expect(await app.terminals.api.list()).toMatchObject([{ id: 't-old' }])
  expect(app.store.value.terminals).toHaveLength(1)
})

describe.skipIf(windows)('closing and reopening', () => {
  it('brings back the same process and screen', async () => {
    await startHost()
    const app = await start()
    const project = await app.projects.projectsApi.add(repo())
    const { id } = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 80, rows: 24, agentId: null, command: 'KEPT=yes; echo first-$KEPT' })
    await app.terminals.api.rename(id, 'Server')
    const out = collect(app.on)
    const snap = await app.terminals.api.attach(id)
    await vi.waitFor(() => expect(snap.data + out.text()).toContain('first-yes'), 4000)
    await app.terminals.api.close(id, { keep: true })
    expect(await app.terminals.api.list()).toEqual([])
    expect(app.store.value.terminals).toEqual([])
    expect(await app.terminals.api.reopen(id)).toMatchObject({ id, title: 'Server', exitCode: null })
    expect((await app.terminals.api.attach(id)).data).toContain('first-yes')
    await app.terminals.api.write(id, 'echo still-$KEPT\r')
    await vi.waitFor(() => expect(out.text()).toContain('still-yes'), 4000)
    await app.terminals.api.close(id)
    await expect(app.terminals.api.reopen(id)).rejects.toMatchObject({ code: 'not-found' })
  })
  it('ends the process after a while, and reopens a shell with the old screen', async () => {
    await startHost()
    const app = await start({ keepMs: 50 })
    const project = await app.projects.projectsApi.add(repo())
    const { id } = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 80, rows: 24, agentId: null, command: `echo $$ > ${dir}/pid; echo old-$((40+2))` })
    const out = collect(app.on)
    const snap = await app.terminals.api.attach(id)
    await vi.waitFor(() => expect(snap.data + out.text()).toContain('old-42'), 4000)
    const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'))
    await app.terminals.api.close(id, { keep: true })
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 4000)
    expect(await app.terminals.api.reopen(id)).toMatchObject({ id, exitCode: null })
    expect((await app.terminals.api.attach(id)).data).toContain('old-42')
    await app.terminals.api.write(id, 'echo new-$((50+2))\r')
    await vi.waitFor(() => expect(out.text()).toContain('new-52'), 4000)
    await app.terminals.api.close(id)
  })
  it('leaves no closed process behind when Hive or its worktree goes', async () => {
    await startHost()
    const app = await start()
    const project = await app.projects.projectsApi.add(repo())
    const worktreeId = project.worktrees[0]!.id
    const run = async (name: string) => {
      const { id } = await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: null, command: `echo $$ > ${dir}/${name}` })
      await vi.waitFor(() => expect(readFileSync(join(dir, name), 'utf8')).toMatch(/\d+\n/), 4000)
      await app.terminals.api.close(id, { keep: true })
      return { id, pid: Number(readFileSync(join(dir, name), 'utf8')) }
    }
    const one = await run('one')
    await app.terminals.closeFor([worktreeId])
    expect(() => process.kill(one.pid, 0)).toThrow()
    await expect(app.terminals.api.reopen(one.id)).rejects.toMatchObject({ code: 'not-found' })
    const two = await run('two')
    app.stop()
    await vi.waitFor(() => expect(() => process.kill(two.pid, 0)).toThrow(), 4000)
  })
})

describe.skipIf(windows)('after the computer restarts', () => {
  it('brings an open shell back with its text and in its folder', async () => {
    await startHost()
    const first = await start()
    const path = repo()
    mkdirSync(join(path, 'deep'))
    const project = await first.projects.projectsApi.add(path)
    const worktreeId = project.worktrees[0]!.id
    const { id } = await first.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: null, command: 'cd deep; echo said-$((40+2))' })
    const file = join(dir, 'data', 'screens', `${id}.json`)
    await vi.waitFor(() => expect(readFileSync(file, 'utf8')).toContain('said-42'), 8000)
    first.store.flush()

    // Another runtime folder has no host, as after a restart.
    vi.stubEnv('XDG_RUNTIME_DIR', join(dir, 'run2'))
    await startHost()
    const second = await start()
    expect(await second.terminals.api.list()).toMatchObject([{ id, exitCode: null }])
    expect((await second.terminals.api.attach(id)).data).toContain('said-42')
    const out = collect(second.on)
    await second.terminals.api.write(id, 'echo "in-$(pwd)"\r')
    if (process.platform === 'linux') await vi.waitFor(() => expect(out.text()).toContain(`in-${join(path, 'deep')}`), 4000)
    await second.terminals.api.close(id)
    expect(existsSync(file)).toBe(false)
    await first.terminals.api.close(id)
  }, 20_000)
  it('does not take a shell that the system ended for one the user closed', async () => {
    await startHost()
    const app = await start()
    const project = await app.projects.projectsApi.add(repo())
    const worktreeId = project.worktrees[0]!.id
    const run = async (command: string) => (await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: null, command })).id
    const ended = (id: string) => vi.waitFor(async () => expect((await app.terminals.api.list()).find((t) => t.id === id)!.exitCode).not.toBeNull(), 4000)
    const killed = await run('kill -HUP $$')
    await ended(killed)
    app.terminals.hold()
    const left = await run('exit 0')
    await ended(left)
    expect(app.store.value.terminals.map((t) => t.id)).toEqual([killed, left])
  })
})

describe.skipIf(windows)('after Hive quits', () => {
  it('reopens what was closed before: the text of a shell and the conversation of an agent', async () => {
    await startHost()
    const opencode = fakeAgent('opencode', '2.5.1')
    const first = await start({ commands: { opencode } })
    const project = await first.projects.projectsApi.add(repo())
    const worktreeId = project.worktrees[0]!.id
    const shell = await first.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: null, command: 'echo said-$((40+2))' })
    const agent = await first.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: 'opencode' })
    const out = collect(first.on)
    const snap = await first.terminals.api.attach(shell.id)
    await vi.waitFor(() => expect(snap.data + out.text()).toContain('said-42'), 4000)
    await first.terminals.api.attach(agent.id)
    await vi.waitFor(() => expect(startedWith(opencode)).toHaveLength(1), 4000)
    await first.terminals.api.close(shell.id, { keep: true })
    await first.terminals.api.close(agent.id, { keep: true })
    // Quitting at once must not lose them.
    first.stop()
    expect(readFileSync(join(dir, 'data', 'closed.json'), 'utf8')).toContain('said-42')

    const second = await start({ commands: { opencode } })
    expect(await second.terminals.api.list()).toEqual([])
    await second.terminals.api.reopen(shell.id)
    expect((await second.terminals.api.attach(shell.id)).data).toContain('said-42')
    await second.terminals.api.reopen(agent.id)
    await second.terminals.api.attach(agent.id)
    await vi.waitFor(() => expect(startedWith(opencode)).toHaveLength(2), 4000)
    expect(startedWith(opencode)[1]).toBe(startedWith(opencode)[0])
    await second.terminals.closeFor([worktreeId])
    second.stop()
    expect(readFileSync(join(dir, 'data', 'closed.json'), 'utf8')).toBe('[]')
  })
})

describe.skipIf(windows)('agents that report their state', () => {
  it('follows OpenCode, and opens the same session again', async () => {
    await startHost()
    const opencode = fakeAgent('opencode', '2.5.1')
    const app = await start({ keepMs: 0, commands: { opencode } })
    const project = await app.projects.projectsApi.add(repo())
    const { id } = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 80, rows: 24, agentId: 'opencode' })
    await app.terminals.api.attach(id)
    await vi.waitFor(() => expect(readFileSync(`${opencode}.answer`, 'utf8')).toMatch(/^\]7501;\?:states=.*blocked.*:kinds=/), 4000)
    const says = async (report: string, state: AgentState) => {
      await app.terminals.api.write(id, `${report}\r`)
      await vi.waitFor(async () => expect((await app.terminals.api.list())[0]!.agent!.state).toBe(state), 4000)
    }
    await says('state=idle', 'idle')
    await says('state=working', 'working')
    await says('state=blocked:id=ses_x:kind=permission', 'needs-input')
    await says('state=clear:id=ses_x', 'working')
    await says('state=idle', 'done')
    await says('state=working', 'working')
    await app.terminals.api.write(id, '\x03')
    await vi.waitFor(async () => expect((await app.terminals.api.list())[0]!.agent!.state).toBe('exited'), 4000)
    const [first] = startedWith(opencode)
    expect(first).toMatch(/^--auto --session ses_\w+$/)
    await app.terminals.api.close(id, { keep: true })
    await app.terminals.api.reopen(id)
    await app.terminals.api.attach(id)
    await vi.waitFor(() => expect(startedWith(opencode)).toHaveLength(2), 4000)
    expect(startedWith(opencode)[1]).toBe('--auto --session ses_x')
    await app.terminals.api.close(id)
  })
  it('sends a message to an agent that is free, and leaves what the user was typing alone', async () => {
    await startHost()
    const opencode = join(dir, 'opencode')
    writeFileSync(opencode, `#!/bin/bash
[ "$1" = --version ] && { echo 2.5.1; exit; }
stty -echo
say() { printf '\\033]7501;state=%s\\033\\\\' "$1"; }
say idle
while read -r line; do
  # Before it is noted, because the test goes on as soon as it is.
  [ "$line" = paste-on ] && printf '\\033[?2004h'
  printf '%s\\n' "$line" >> ${opencode}.got
  case "$line" in
    *201~) say working;;
    free) say idle;;
    ask) say blocked;;
  esac
done
`)
    chmodSync(opencode, 0o755)
    const app = await start({ commands: { opencode } })
    const worktreeId = (await app.projects.projectsApi.add(repo())).worktrees[0]!.id
    const { id } = await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: 'opencode' })
    const got = () => { try { return readFileSync(`${opencode}.got`, 'utf8') } catch { return '' } }
    const state = async () => (await app.terminals.api.list())[0]!.agent!.state
    await app.terminals.api.write(id, 'free\r')
    await vi.waitFor(() => expect(got()).toContain('free'), 4000)
    // Without pasted text as text, every line would be an answer.
    await expect(app.terminals.message(id, worktreeId, 'one\ntwo')).rejects.toMatchObject({ code: 'conflict' })
    await app.terminals.api.write(id, 'paste-on\r')
    await vi.waitFor(() => expect(got()).toContain('paste-on'), 4000)

    expect(await app.terminals.message(id, worktreeId, 'one\n\x1b[201~two')).toBe(true)
    expect(got()).toContain('\x1b[200~one\n[201~two\x1b[201~\n')
    await expect(app.terminals.message(id, worktreeId, 'busy')).rejects.toMatchObject({ code: 'conflict' })
    await app.terminals.api.write(id, 'free\r')
    await vi.waitFor(async () => expect(await state()).not.toBe('working'), 4000)

    await app.terminals.api.write(id, 'half typed')
    expect(await app.terminals.message(id, worktreeId, 'three')).toBe(false)
    expect(got()).not.toContain('three')
    await app.terminals.api.write(id, '\r')
    await vi.waitFor(() => expect(got()).toContain('half typed\x1b[200~three'), 4000)

    await app.terminals.api.write(id, 'ask\r')
    await vi.waitFor(async () => expect(await state()).toBe('needs-input'), 4000)
    await expect(app.terminals.message(id, worktreeId, 'y')).rejects.toMatchObject({ code: 'conflict' })
    await expect(app.terminals.message(id, 'w-other', 'y')).rejects.toMatchObject({ code: 'invalid' })
    await app.terminals.api.close(id)
  }, 20_000)
  it('never types a review into a plain shell', async () => {
    await startHost()
    const app = await start()
    const worktreeId = (await app.projects.projectsApi.add(repo())).worktrees[0]!.id
    const { id } = await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: null })
    await expect(app.terminals.message(id, worktreeId, 'rm x')).rejects.toMatchObject({ code: 'conflict' })
    await app.terminals.api.close(id)
  })
  it('gives OpenCode 1 neither the flag nor the session it does not know', async () => {
    await startHost()
    const opencode = fakeAgent('opencode', '1.9.0')
    const app = await start({ commands: { opencode } })
    const project = await app.projects.projectsApi.add(repo())
    const { id } = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 80, rows: 24, agentId: 'opencode' })
    await app.terminals.api.attach(id)
    await vi.waitFor(() => expect(startedWith(opencode)).toEqual(['']), 4000)
    await app.terminals.api.close(id)
  })
  it.runIf(process.platform === 'linux')('goes on with the Claude typed into a shell after the computer restarts', async () => {
    const id = '0a1b2c3d-0000-4000-8000-000000000001'
    const folder = join(dir, 'claude home')
    const bin = join(dir, 'bin')
    const path = repo()
    mkdirSync(bin)
    mkdirSync(join(folder, 'sessions'), { recursive: true })
    mkdirSync(join(folder, 'projects', path.replace(/[^a-zA-Z0-9]/g, '-')), { recursive: true })
    writeFileSync(join(folder, 'projects', path.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`), '{}\n')
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$@" >> '${dir}/typed'\necho '{"sessionId":"${id}","cwd":"${path}"}' > "$CLAUDE_CONFIG_DIR/sessions/$$.json"\nread end\n`)
    chmodSync(join(bin, 'claude'), 0o755)
    vi.stubEnv('PATH', `${bin}:${process.env['PATH']}`)
    const typed = () => (existsSync(join(dir, 'typed')) ? readFileSync(join(dir, 'typed'), 'utf8').trim().split('\n') : [])

    await startHost()
    const app = await start({ typedMs: 50 })
    const project = await app.projects.projectsApi.add(path)
    const shell = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 80, rows: 24, agentId: null })
    await app.terminals.api.attach(shell.id)
    await app.terminals.api.write(shell.id, `CLAUDE_CONFIG_DIR='${folder}' claude -c --dangerously-skip-permissions 'a private message'\r`)
    const shown = async (of: typeof app) => (await of.terminals.api.list())[0]?.shellAgent
    const kept = () => app.store.value.terminals[0]?.typed
    await vi.waitFor(() => expect(kept()).toBe(`CLAUDE_CONFIG_DIR='${folder}' claude --resume ${id} --dangerously-skip-permissions`), 4000)
    expect(await shown(app)).toBe('claude')
    app.stop()

    // Another runtime folder has no host, as after a restart.
    vi.stubEnv('XDG_RUNTIME_DIR', join(dir, 'restarted'))
    await startHost()
    const second = await start({ typedMs: 50 })
    await second.terminals.api.attach(shell.id)
    await vi.waitFor(() => expect(typed()).toHaveLength(2), 4000)
    expect(typed()[1]).toBe(`--resume ${id} --dangerously-skip-permissions`)
    // Once the user leaves it, the next start is a plain shell again.
    await vi.waitFor(() => expect(second.store.value.terminals[0]?.typed).toContain(id), 4000)
    await second.terminals.api.write(shell.id, '\r')
    await vi.waitFor(() => expect(second.store.value.terminals[0]?.typed).toBeNull(), 4000)
    expect(await shown(second)).toBeNull()
    await second.terminals.api.close(shell.id)
  })
  it.runIf(process.platform === 'linux')('gives shells the login in use, and says which one a typed agent has', async () => {
    const id = '0a1b2c3d-0000-4000-8000-000000000002'
    const path = repo()
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    const login = (name: string) => {
      const folder = join(dir, name)
      mkdirSync(join(folder, 'sessions'), { recursive: true })
      mkdirSync(join(folder, 'projects', path.replace(/[^a-zA-Z0-9]/g, '-')), { recursive: true })
      writeFileSync(join(folder, 'projects', path.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`), '{}\n')
      return folder
    }
    const chosen = login('chosen')
    const own = login('own')
    const next = login('next')
    let inUse = 'claude-chosen'
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$@" >> '${dir}/ran'\necho '{"sessionId":"${id}","cwd":"${path}"}' > "$CLAUDE_CONFIG_DIR/sessions/$$.json"\nread end\n`)
    chmodSync(join(bin, 'claude'), 0o755)
    vi.stubEnv('PATH', `${bin}:${process.env['PATH']}`)
    await startHost()
    const app = await start({
      typedMs: 50,
      accounts: {
        forShell: () => ({ CLAUDE_CONFIG_DIR: chosen }),
        accountAt: (_, given) => (given['CLAUDE_CONFIG_DIR'] === chosen ? 'claude-chosen' : given['CLAUDE_CONFIG_DIR'] === next ? 'claude-next' : null),
        forAgent: () => ({ id: inUse, env: {} }), prefix: () => [`CLAUDE_CONFIG_DIR=${inUse === 'claude-next' ? next : chosen}`]
      }
    })
    const project = await app.projects.projectsApi.add(path)
    const shell = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 80, rows: 24, agentId: null })
    await app.terminals.api.attach(shell.id)
    await app.terminals.api.write(shell.id, 'claude --effort high\r')
    const shown = async () => (await app.terminals.api.list())[0]
    await vi.waitFor(async () => expect(await shown()).toMatchObject({ shellAgent: 'claude', shellAccountId: 'claude-chosen' }), 4000)
    // Without the folder, so that the next shell decides.
    await vi.waitFor(() => expect(app.store.value.terminals[0]?.typed).toBe(`claude --resume ${id} --effort high`), 4000)
    expect(app.terminals.usesAccount('claude-chosen')).toBe(true)
    expect(app.terminals.conversations()).toEqual([{ agentId: 'claude', sessionId: id, accountId: 'claude-chosen' }])
    // Choosing another account moves it, in the same shell and with the same conversation.
    const before = app.store.value.terminals[0]!.id
    await app.terminals.api.useAccount(shell.id)
    expect(await shown()).toMatchObject({ shellAccountId: 'claude-chosen' })
    inUse = 'claude-next'
    await app.terminals.api.useAccount(shell.id)
    await vi.waitFor(async () => expect(await shown()).toMatchObject({ id: before, shellAgent: 'claude', shellAccountId: 'claude-next', exitCode: null }), 6000)
    expect(readFileSync(join(dir, 'ran'), 'utf8').trim().split('\n')).toEqual(['--effort high', `--resume ${id} --effort high`])
    await app.terminals.api.write(shell.id, '\r')
    await vi.waitFor(async () => expect(await shown()).toMatchObject({ shellAgent: null, shellAccountId: null }), 4000)
    // A folder the user names wins.
    await app.terminals.api.write(shell.id, `CLAUDE_CONFIG_DIR='${own}' claude\r`)
    await vi.waitFor(async () => expect(await shown()).toMatchObject({ shellAgent: 'claude', shellAccountId: null }), 4000)
    await vi.waitFor(() => expect(app.store.value.terminals[0]?.typed).toContain(`CLAUDE_CONFIG_DIR=${own} `), 4000)
    expect(app.terminals.usesAccount('claude-chosen')).toBe(false)
    await app.terminals.api.close(shell.id)
  })
  it('starts an agent that another one opened with the command for that, and remembers it', async () => {
    const path = repo()
    const bin = join(dir, 'other')
    writeFileSync(bin, `#!/bin/sh\necho "$@" >> '${dir}/ran'\nread end\n`)
    chmodSync(bin, 0o755)
    await startHost()
    const calledAs = [bin, '--yolo']
    const first = await start({ commands: { codex: '/bin/false' }, calledAs })
    const worktreeId = (await first.projects.projectsApi.add(path)).worktrees[0]!.id
    const ran = () => readFileSync(join(dir, 'ran'), 'utf8').trim().split('\n')
    const { id } = await first.terminals.openCalled({ worktreeId, agentId: 'codex', accountId: null, name: 'helper', prompt: 'look' })
    await vi.waitFor(() => expect(ran()).toEqual(['--yolo look']), 4000)
    expect(await first.terminals.api.list()).toMatchObject([{ id, title: 'helper' }])
    expect(first.store.value.terminals[0]).toMatchObject({ called: true })
  })
  it('starts an agent with the account it was asked for, and never with another one', async () => {
    const path = repo()
    const bin = join(dir, 'agent')
    writeFileSync(bin, `#!/bin/sh\necho "$CODEX_HOME" > '${dir}/home'\nread end\n`)
    chmodSync(bin, 0o755)
    await startHost()
    const app = await start({
      commands: { codex: bin },
      accounts: {
        forShell: () => ({}), accountAt: () => null, prefix: () => [],
        forAgent: (_, id) => (id === 'work' ? { id, env: { CODEX_HOME: 'work-home' } } : { id: 'in-use', env: { CODEX_HOME: 'usual' } })
      }
    })
    const worktreeId = (await app.projects.projectsApi.add(path)).worktrees[0]!.id
    const input = { worktreeId, cols: 80, rows: 24, agentId: 'codex' } as const
    expect((await app.terminals.api.create({ ...input, accountId: 'work' })).agent?.accountId).toBe('work')
    await vi.waitFor(() => expect(readFileSync(join(dir, 'home'), 'utf8').trim()).toBe('work-home'), 4000)
    await expect(app.terminals.api.create({ ...input, accountId: 'removed' })).rejects.toMatchObject({ code: 'not-found' })
    expect(await app.terminals.api.list()).toHaveLength(1)
    expect((await app.terminals.api.create(input)).agent?.accountId).toBe('in-use')
  })
  it.runIf(process.platform === 'linux')('continues the conversation of Codex, not the one of its subagent', async () => {
    await startHost()
    const own = '01a2804c-0641-7603-9eef-aeb68f189c53'
    const file = (time: string, id: string, source: string) => {
      const path = join(dir, `rollout-2026-12-16T${time}-${id}.jsonl`)
      writeFileSync(path, JSON.stringify({ type: 'session_meta', payload: { id, thread_source: source } }) + '\n')
      return path
    }
    const codex = fakeAgent('codex', '0.178.0', `exec 7>>${file('16-19-55', own, 'user')} 8>>${file('16-20-00', own.replace('01a', '02b'), 'subagent')}`)
    const app = await start({ commands: { codex } })
    const project = await app.projects.projectsApi.add(repo())
    const worktreeId = project.worktrees[0]!.id
    const { id } = await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: 'codex' })
    await app.terminals.api.attach(id)
    await vi.waitFor(() => expect(existsSync(`${codex}.answer`)).toBe(true), 4000)
    const next = await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: 'codex', continueFrom: id })
    await app.terminals.api.attach(next.id)
    await vi.waitFor(() => expect(startedWith(codex)).toHaveLength(2), 4000)
    expect(startedWith(codex)[0]).not.toContain('resume')
    expect(startedWith(codex)[1]).toMatch(new RegExp(`resume ${own}$`))
    await app.terminals.closeFor([worktreeId])
  })
})

describe.runIf(windows)('on Windows', () => {
  const argv = 'process.stdout.write(JSON.stringify(process.argv.slice(2)))'
  const run = (file: string, args: string[]) =>
    new Promise<string[]>((done, fail) => runCommand(file, args, { env: cleanEnv(process.env) }, (error, stdout) => (error ? fail(error) : done(JSON.parse(String(stdout)) as string[]))))
  /** As npm writes it, for a package named `name`. */
  function npmShim(name: string, script: string): string {
    mkdirSync(join(dir, 'node_modules', name), { recursive: true })
    writeFileSync(join(dir, 'node_modules', name, 'cli.js'), script)
    const path = join(dir, `${name}.cmd`)
    writeFileSync(path, ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '', 'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '', `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\${name}\\cli.js" %*`].join('\r\n'))
    return path
  }

  it('starts what npm installed with the arguments untouched', async () => {
    const args = ['two words', 'a\nb', '%PATH%', '{"a":"b c"}', 'x & echo no', '^caret!', 'back\\slash\\', '']
    expect(await run(npmShim('tool', argv), args)).toEqual(args)
    const plain = join(dir, 'plain.cmd')
    writeFileSync(join(dir, 'plain.js'), argv)
    writeFileSync(plain, '@node "%~dp0plain.js" %*\r\n')
    const simple = ['two words', '%PATH%', '{"a":"b c"}', 'x & echo no']
    expect(await run(plain, simple)).toEqual(simple)
  })
  it('runs PowerShell, ends what it started, and reopens it with its text in its folder', async () => {
    await startHost()
    const app = await start({ keepMs: 50 })
    const path = repo()
    mkdirSync(join(path, 'deep'))
    const project = await app.projects.projectsApi.add(path)
    expect(project).toMatchObject({ path, worktrees: [{ branch: 'main', path }] })
    const { id, title } = await app.terminals.api.create({ worktreeId: project.worktrees[0]!.id, cols: 90, rows: 24, agentId: null })
    expect(title).toMatch(/^(pwsh|powershell)$/)
    const out = collect(app.on)
    await app.terminals.api.attach(id)
    const pids = join(dir, 'pid')
    await app.terminals.api.write(id, `cd deep; Start-Process -NoNewWindow ping '-n 300 127.0.0.1' -PassThru | % Id | Set-Content '${pids}'; echo "old-$(40+2)"\r`)
    await vi.waitFor(() => expect(out.text()).toContain('old-42'), 20_000)
    const pid = Number(readFileSync(pids, 'utf8'))
    expect(() => process.kill(pid, 0)).not.toThrow()
    await app.terminals.api.close(id, { keep: true })
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 10_000)
    await vi.waitFor(() => expect(app.closedStore.value[0]).toMatchObject({ folder: join(path, 'deep') }), 10_000)
    await app.terminals.api.reopen(id)
    expect((await app.terminals.api.attach(id)).data).toContain('old-42')
    await app.terminals.api.write(id, 'echo "in-$(Split-Path -Leaf $PWD)"\r')
    await vi.waitFor(() => expect(out.text()).toContain('in-deep'), 20_000)
    expect((await app.terminals.api.attach(id)).data).toContain('old-42')
    await app.terminals.api.close(id)
  }, 60_000)
  it('hears what an agent says, and continues the conversation of Codex', async () => {
    await startHost()
    const own = '01a2804c-0641-7603-9eef-aeb68f189c53'
    const now = new Date()
    const day = join(dir, 'codex', 'sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'))
    const path = repo()
    mkdirSync(day, { recursive: true })
    vi.stubEnv('CODEX_HOME', join(dir, 'codex'))
    const codex = npmShim('codex', `
      const fs = require('fs')
      if (process.argv[2] === '--version') { console.log('0.178.0'); process.exit() }
      fs.appendFileSync(${JSON.stringify(join(dir, 'args'))}, process.argv.slice(2).join(' ') + '\\n')
      fs.writeFileSync(${JSON.stringify(join(day, `rollout-2026-12-16T16-19-55-${own}.jsonl`))}, JSON.stringify({ payload: { cwd: ${JSON.stringify(path)}, thread_source: 'user' } }))
      process.stdout.write('\\x1b]7501;state=blocked:kind=permission:app=codex\\x07')
      setInterval(() => {}, 1000)`)
    const app = await start({ commands: { codex } })
    const project = await app.projects.projectsApi.add(path)
    const worktreeId = project.worktrees[0]!.id
    const { id } = await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: 'codex' })
    await app.terminals.api.attach(id)
    await vi.waitFor(async () => expect((await app.terminals.api.list())[0]!.agent!.state).toBe('needs-input'), 15_000)
    const next = await app.terminals.api.create({ worktreeId, cols: 80, rows: 24, agentId: 'codex', continueFrom: id })
    await app.terminals.api.attach(next.id)
    await vi.waitFor(() => expect(readFileSync(join(dir, 'args'), 'utf8').trim().split('\n')[1]).toContain(`resume ${own}`), 15_000)
    await app.terminals.closeFor([worktreeId])
  }, 60_000)
  it('shares folders and files without an administrator, and removing the copy leaves them', () => {
    const from = join(dir, 'from')
    mkdirSync(join(from, 'sessions'), { recursive: true })
    writeFileSync(join(from, 'sessions', 'one'), '1')
    writeFileSync(join(from, 'config.toml'), 'x')
    share(from, join(dir, 'to'), ['sessions', 'config.toml', 'missing'])
    expect(readFileSync(join(dir, 'to', 'sessions', 'one'), 'utf8')).toBe('1')
    expect(readFileSync(join(dir, 'to', 'config.toml'), 'utf8')).toBe('x')
    rmSync(join(dir, 'to'), { recursive: true })
    expect(readFileSync(join(from, 'sessions', 'one'), 'utf8')).toBe('1')
    expect(existsSync(join(from, 'config.toml'))).toBe(true)
  })
  it('lists the fonts', async () => {
    expect(await listFonts(cleanEnv(process.env))).toContainEqual({ name: 'Consolas', monospace: true })
  }, 40_000)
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
  it.skipIf(windows)('prepares a new worktree: copies what Git does not track, and runs the command in a tab of its own', async () => {
    await startHost()
    const app = await start()
    const path = repo()
    const { id: projectId } = await app.projects.projectsApi.add(path)
    mkdirSync(join(path, 'apps/web/cache'), { recursive: true })
    writeFileSync(join(path, '.env'), 'KEY=1')
    writeFileSync(join(path, 'apps/web/.env.local'), 'KEY=2')
    writeFileSync(join(path, 'apps/web/cache/a b'), 'x')
    writeFileSync(join(path, 'secret.txt'), 'x')
    await expect(app.projects.projectsApi.update(projectId, { setup: { command: '', copy: ['../other'] } })).rejects.toMatchObject({ code: 'invalid' })
    await app.projects.projectsApi.update(projectId, { setup: { command: 'echo ready > done.txt', copy: ['**/.env*', 'apps/web/cache/', 'missing'] } })
    const worktree = await app.projects.worktreesApi.create({ projectId, name: 'prepared', branch: 'prepared', baseRef: null })
    expect(readFileSync(join(worktree.path, '.env'), 'utf8')).toBe('KEY=1')
    expect(readFileSync(join(worktree.path, 'apps/web/.env.local'), 'utf8')).toBe('KEY=2')
    expect(existsSync(join(worktree.path, 'apps/web/cache/a b'))).toBe(true)
    expect(existsSync(join(worktree.path, 'secret.txt'))).toBe(false)
    const [terminal] = await app.terminals.api.list()
    expect((await app.projects.worktreesApi.getLayout(worktree.id)).tabs).toMatchObject([{ root: { content: { terminalId: terminal!.id } } }])
    await vi.waitFor(() => expect(readFileSync(join(worktree.path, 'done.txt'), 'utf8')).toBe('ready\n'), 4000)
    await app.terminals.api.close(terminal!.id)
  })

  it('keeps the projects of a folder together, also after a restart', async () => {
    await startHost()
    const app = await start()
    const api = app.projects.projectsApi
    const ids: string[] = []
    for (const name of ['a', 'b', 'c']) {
      mkdirSync(join(dir, name))
      ids.push((await api.add(join(dir, name))).id)
    }
    const [a, b, c] = ids as [string, string, string]
    await api.update(a, { folder: ' Work ' })
    await api.update(c, { folder: 'Work' })
    const shown = async (from: typeof api) => (await from.list()).map((p) => [p.id, p.folder ?? null])
    expect(await shown(api)).toEqual([[a, 'Work'], [c, 'Work'], [b, null]])
    await api.reorder([c, b, a])
    await api.update(c, { name: 'Renamed' })
    expect(await shown(api)).toEqual([[c, 'Work'], [a, 'Work'], [b, null]])
    await expect(api.update(a, { folder: '  ' })).rejects.toMatchObject({ code: 'invalid' })
    app.stop()
    const again = (await start()).projects.projectsApi
    expect(await shown(again)).toEqual([[c, 'Work'], [a, 'Work'], [b, null]])
    await again.update(c, { folder: null })
    expect(await shown(again)).toEqual([[a, 'Work'], [c, null], [b, null]])
  })

  it('remembers names and layouts, and forgets them with the project without touching files', async () => {
    await startHost()
    const path = repo()
    const first = await start()
    const { id, worktrees } = await first.projects.projectsApi.add(path)
    const tree = worktrees[0]!.id
    await first.projects.worktreesApi.rename(tree, 'Storefront')
    await first.projects.worktreesApi.saveLayout(tree, { tabs: [], activeTabId: 'x', closed: [{ tab: { id: 'c', customTitle: null, pinned: false, activePaneId: 'p', root: { type: 'leaf', id: 'p', content: { kind: 'terminal', terminalId: 't' } } }, terminals: [{ id: 't', agentId: null, title: 'Server' }] }] })
    await expect(first.projects.worktreesApi.saveLayout(tree, { tabs: [{}] } as never)).rejects.toMatchObject({ code: 'invalid' })
    first.stop()
    const second = await start()
    expect(second.projects.list()[0]!.worktrees[0]!.name).toBe('Storefront')
    expect(await second.projects.worktreesApi.getLayout(tree)).toMatchObject({ activeTabId: 'x', closed: [{ terminals: [{ title: 'Server' }] }] })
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
    const hashes = `${'a'.repeat(40)} ${'b'.repeat(40)}`
    expect(countStatus([`# branch.oid ${'a'.repeat(40)}`, '# branch.head main', `2 R. N... 100644 100644 100644 ${hashes} R100 new`, 'old', '? x', `1 .M N... 100644 100644 100644 ${hashes} y`, ''].join('\0'))).toBe(3)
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
  it('names a Windows console after its program', () => {
    const path = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    expect([path, `Administrator: ${path}`, 'C:\\Windows\\cmd.exe - npm run dev', 'C:\\code\\shop'].map(shellTitle)).toEqual(['powershell', 'powershell', 'npm run dev', 'C:\\code\\shop'])
  })
  it.skipIf(windows)('reads PATH from the shell and hides where Hive was started from', async () => {
    vi.stubEnv('CLAUDECODE', '1')
    vi.stubEnv('ORCA_PANE', 'x')
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
    const env = await readShellEnv('/bin/sh')
    expect(env['PATH']).toBeTruthy()
    expect(Object.keys(env).filter((k) => /CLAUDECODE|ORCA|ELECTRON/.test(k))).toEqual([])
  })
})
