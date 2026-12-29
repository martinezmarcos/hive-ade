import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOT_FACES, DEFAULT_SETTINGS, faceFor, HARNESS_PRESETS, HiveError, MAX_INSTRUCTIONS, MAX_MEMBERS, MAX_MEMBER_INSTRUCTIONS, type HarnessInput, type HarnessMember, type TerminalInfo, type Worktree } from '@shared/contract'
import type { SpawnSpec } from '../../pty-host/protocol'
import { AgentSignals } from './agent-signals'
import { Agents } from './agents'
import { Harnesses, parseHarnesses } from './harnesses'
import { JsonFile } from './json-file'
import { parseState, parseTalks } from './state'
import { Terminals } from './terminals'

const windows = process.platform === 'win32'
let dir: string
let inUse = false
beforeEach(() => {
  inUse = false
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-harness-')))
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

const INPUT: HarnessInput = { name: 'Backend', agentId: 'claude', face: BOT_FACES[0]!, description: '', instructions: 'Stay in src/main.', model: null, accountId: null, canEdit: true, connectors: true, projectId: null, checks: '', retries: 1, members: [] }
const MEMBER: HarnessMember = { botId: null, name: 'Añadidor', description: 'Writes code', instructions: 'Write it.', model: 'haiku', canEdit: true }
const create = (store = new JsonFile(join(dir, 'harnesses.json'), parseHarnesses)) => new Harnesses({
  store, dir: join(dir, "it's here"), emit: () => {},
  hasProject: (id) => id === 'p-1' || id === 'p-2', hasAccount: (_, id) => id === 'work', activeAccount: () => 'main', inUse: () => inUse, models: async () => [], open: async () => { throw new Error('not here') }, removed: () => {}
})

describe('harnesses', () => {
  it('has presets that can be saved as they are', async () => {
    const harnesses = create()
    for (const { input } of HARNESS_PRESETS) await harnesses.api.save(null, input)
    expect((await harnesses.api.list()).map((h) => h.name)).toEqual(HARNESS_PRESETS.map((p) => p.input.name))
  })

  it('refuses what would not start, and says what is wrong', async () => {
    const { api } = create()
    await expect(api.save(null, { ...INPUT, name: ' ' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(api.save(null, { ...INPUT, model: '--dangerously-skip-permissions' })).rejects.toThrow('model')
    await expect(api.save(null, { ...INPUT, instructions: 'x'.repeat(MAX_INSTRUCTIONS + 1) })).rejects.toThrow(String(MAX_INSTRUCTIONS))
    await expect(api.save(null, { ...INPUT, name: 'x'.repeat(61) })).rejects.toThrow('The name can have up to 60')
    await expect(api.save(null, { ...INPUT, checks: 'x'.repeat(4001) })).rejects.toThrow('The checks can have up to 4000')
    await expect(api.save(null, { ...INPUT, projectId: 'gone' })).rejects.toMatchObject({ code: 'not-found' })
    await expect(api.save(null, { ...INPUT, accountId: 'gone' })).rejects.toMatchObject({ code: 'not-found' })
    await expect(api.save('gone', INPUT)).rejects.toMatchObject({ code: 'not-found' })
  })

  it('refuses a team that would not start', async () => {
    const { api } = create()
    const save = (...members: HarnessMember[]) => api.save(null, { ...INPUT, members })
    await expect(save(MEMBER, { ...MEMBER, name: 'anadidor!' })).rejects.toThrow('same name')
    await expect(save({ ...MEMBER, name: '?!' })).rejects.toThrow('a name')
    await expect(save({ ...MEMBER, model: '-x' })).rejects.toThrow('model')
    await expect(save({ ...MEMBER, instructions: 'x'.repeat(MAX_MEMBER_INSTRUCTIONS + 1) })).rejects.toThrow(String(MAX_MEMBER_INSTRUCTIONS))
    await expect(save(...Array.from({ length: MAX_MEMBERS + 1 }, (_, i) => ({ ...MEMBER, name: `m${i}` })))).rejects.toThrow(`up to ${MAX_MEMBERS}`)
  })

  it('starts without the connectors of the user only when asked, and says so to the agent', async () => {
    const harnesses = create()
    const launch = async (connectors: boolean) => harnesses.launch((await harnesses.api.save(null, { ...INPUT, connectors })).id, 't-1').args
    expect(await launch(true)).not.toContain('--strict-mcp-config')
    const args = await launch(false)
    expect(args).toContain('--strict-mcp-config')
    expect(args[args.indexOf('--append-system-prompt') + 1]).toContain('Use my connectors')
    const { connectors: _, ...before } = INPUT
    expect(parseHarnesses([{ ...before, id: 'h-old' }])).toMatchObject([{ id: 'h-old', connectors: true }])
  })

  it('gives the lead its team, and takes tools only from who must not edit', async () => {
    const harnesses = create()
    const launch = async (more: Partial<HarnessInput>) => harnesses.launch((await harnesses.api.save(null, { ...INPUT, ...more })).id, 't-1')
    const members = [MEMBER, { ...MEMBER, name: 'Second Reader', model: null, canEdit: false }]
    const { args, settings } = await launch({ members, checks: 'npm test' })
    const team = JSON.parse(args[args.indexOf('--agents') + 1]!)
    expect(Object.keys(team)).toEqual(['anadidor', 'second-reader'])
    expect(team.anadidor).toMatchObject({ model: 'haiku', disallowedTools: ['Agent', 'Task'] })
    expect(team['second-reader']).not.toHaveProperty('model')
    expect(team['second-reader'].disallowedTools).toContain('Edit')
    expect(args[args.indexOf('--append-system-prompt') + 1]).toContain('- anadidor (edits files): Writes code')
    expect(settings).toMatchObject({ deny: [], members: { names: ['anadidor'] } })
    expect((await launch({ members })).settings.members).toBeNull()
    expect((await launch({})).args).not.toContain('--agents')
  })

  it('fits the command line of Windows with the biggest team', async () => {
    const harnesses = create()
    const text = (length: number) => '- Say what "this" does, in a line of the usual length, and begin another one.\n'.repeat(length).slice(0, length - 1) + '.'
    const { id } = await harnesses.api.save(null, {
      ...INPUT, instructions: text(MAX_INSTRUCTIONS), members: Array.from({ length: MAX_MEMBERS }, (_, i) => ({ ...MEMBER, name: `m${i}`, description: text(200), instructions: text(MAX_MEMBER_INSTRUCTIONS) }))
    })
    // Every quote and backslash may need one more there.
    const size = harnesses.launch(id, 't-1').args.reduce((sum, arg) => sum + arg.replace(/["\\]/g, '__').length + 3, 0)
    expect(size).toBeLessThan(32_767 - 4_000)
  })

  it('calls the bots of a team inside the lead, or beside it when they need a process of their own', async () => {
    const harnesses = create()
    const bot = (more: Partial<HarnessInput>) => harnesses.api.save(null, { ...INPUT, ...more })
    const [same, other, codex, long] = [await bot({ name: 'Ana', instructions: 'Be Ana.', canEdit: false }), await bot({ name: 'Work One', accountId: 'work' }), await bot({ name: 'Rex', agentId: 'codex' }), await bot({ name: 'Long', instructions: 'x'.repeat(MAX_MEMBER_INSTRUCTIONS + 1) })]
    const link = (h: { id: string; name: string }): HarnessMember => ({ ...MEMBER, botId: h.id, name: h.name, description: `Call ${h.name}` })
    const team = await harnesses.api.save(null, { ...INPUT, name: 'Team', members: [link(same), link(other), link(codex), link(long)] })
    // Kept as a link, so that it does not get old.
    expect(team.members[0]).toEqual({ botId: same.id, name: 'Ana', description: 'Call Ana', instructions: '', model: null, canEdit: false })
    const launch = (accountId: string | null = null) => {
      const { args, settings } = harnesses.launch(team.id, 't-1', accountId)
      return { inside: Object.keys(JSON.parse(args[args.indexOf('--agents') + 1]!)), about: args[args.indexOf('--append-system-prompt') + 1]!, allow: settings.allow, args }
    }
    const first = launch('main')
    expect(first.inside).toEqual(['ana'])
    expect(first.about).toMatch(/'Rex' \(in its own pane, edits files\): Call Rex[\s\S]*hive-agent bot/)
    expect(first.allow).toContain('Bash(hive-agent bot *)')
    // With the login of the lead it needs no process of its own, and the other way round.
    expect(launch('work').inside).toEqual(['work-one'])

    await harnesses.api.save(same.id, { ...INPUT, name: 'Ana Maria', instructions: 'Be better.', canEdit: false })
    expect(launch('main').inside).toEqual(['ana-maria'])
    expect(launch('main').args.join()).toContain('Be better.')
    await expect(harnesses.api.remove(same.id)).rejects.toThrow('in the team Team')
    await expect(harnesses.api.save(same.id, { ...INPUT, members: [MEMBER] })).rejects.toThrow('in the team Team')
    await expect(harnesses.api.save(null, { ...INPUT, members: [link(team)] })).rejects.toThrow('is a team')
    await expect(harnesses.api.save(null, { ...INPUT, members: [{ ...link(same), botId: 'gone' }] })).rejects.toThrow('no longer exists')
    const own = await bot({ name: 'Own', projectId: 'p-1' })
    await expect(harnesses.api.save(null, { ...INPUT, members: [link(own)] })).rejects.toThrow('another project')
    expect(harnesses.byName('ana maria', 'p-1')?.id).toBe(same.id)
    expect(harnesses.byName('Team', 'p-1')).toBeNull()
    expect(harnesses.byName('Own', 'p-2')).toBeNull()
  })

  it('starts a bot of Codex with its role, and with a sandbox when it must not edit', async () => {
    const harnesses = create()
    const save = (more: Partial<HarnessInput>) => harnesses.api.save(null, { ...INPUT, agentId: 'codex', ...more })
    const { id, checks, model, connectors } = await save({ instructions: 'Say "hi"\nand go.', checks: 'npm test', model: 'opus', connectors: false, canEdit: false })
    expect({ checks, model, connectors }).toEqual({ checks: '', model: null, connectors: true })
    const { args, readOnly, env } = harnesses.launch(id, 't-1')
    expect(args[1]).toMatch(/^developer_instructions=".*Say \\"hi\\"\\nand go\."$/)
    expect(args.slice(2)).toEqual(['--sandbox', 'read-only'])
    expect({ readOnly, env }).toEqual({ readOnly: true, env: {} })
    await expect(save({ members: [MEMBER] })).rejects.toThrow('Only Claude Code can lead')
    const { agentId: _, ...old } = INPUT
    expect(parseHarnesses([{ ...old, id: 'h-1' }])).toMatchObject([{ agentId: 'claude' }])
  })

  it('starts a bot of OpenCode with its role beside the prompt of OpenCode, and no way to allow editing', async () => {
    const harnesses = create()
    const save = (more: Partial<HarnessInput>) => harnesses.api.save(null, { ...INPUT, agentId: 'opencode', ...more })
    const { id, checks, model, connectors } = await save({ instructions: 'Say "hi".', checks: 'npm test', model: 'openrouter/qwen/qwen3:free', connectors: false, canEdit: false })
    expect({ checks, model, connectors }).toEqual({ checks: '', model: 'openrouter/qwen/qwen3:free', connectors: true })
    const { args, env, readOnly } = harnesses.launch(id, 't-1')
    // Without it the config of this terminal would be ignored by the server that all share.
    expect(args).toEqual(['--standalone'])
    expect(readOnly).toBe(true)
    const config = JSON.parse(env['OPENCODE_CONFIG_CONTENT']!)
    const deny = [{ action: 'edit', resource: '*', effect: 'deny' }]
    expect(config).toMatchObject({ model: 'openrouter/qwen/qwen3:free', permissions: deny, agents: { build: { permissions: deny } } })
    expect(config.agents.build).not.toHaveProperty('system')
    expect(readFileSync(config.instructions[0], 'utf8')).toContain('Say "hi".')
    harnesses.forget('t-1')
    expect(existsSync(config.instructions[0])).toBe(false)

    const open = harnesses.launch((await save({})).id, 't-2')
    expect(Object.keys(JSON.parse(open.env['OPENCODE_CONFIG_CONTENT']!))).toEqual(['instructions'])
    await expect(save({ members: [MEMBER] })).rejects.toThrow('Only Claude Code can lead')
  })

  it('stays while a terminal works with it', async () => {
    const { api } = create()
    const { id } = await api.save(null, INPUT)
    inUse = true
    await expect(api.remove(id)).rejects.toMatchObject({ code: 'conflict' })
    inUse = false
    await api.remove(id)
    expect(await api.list()).toEqual([])
  })

  it('gives a face to those saved without one, always the same', () => {
    const { face: _, ...old } = INPUT
    const [one] = parseHarnesses([{ ...old, id: 'h-1' }])
    expect(one!.face).toEqual(faceFor('h-1'))
    expect(parseHarnesses([{ ...INPUT, id: 'h-1', face: { ...BOT_FACES[1], piece: 'dragon' as never } }])[0]!.face).toEqual(faceFor('h-1'))
    expect(parseHarnesses([{ ...INPUT, id: 'h-1' }])[0]!.face).toEqual(BOT_FACES[0])
  })

  it('loses only the broken ones of a damaged file', () => {
    expect(parseHarnesses([{ ...INPUT, id: 'h-1' }, { id: 'h-2' }, null])).toMatchObject([{ id: 'h-1' }])
    // From before there were teams, and accounts to choose.
    const { members: _, accountId: __, ...old } = INPUT
    expect(parseHarnesses([{ ...old, id: 'h-1' }])).toEqual([{ ...INPUT, id: 'h-1' }])
    expect(parseHarnesses({ nothing: 'useful' })).toEqual([])
  })
})

describe.skipIf(windows)('the checks of a harness', () => {
  let project: string
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: project, encoding: 'utf8' })
  const signal = () => readFileSync(join(dir, 'signal'), 'utf8').trim()

  /** Runs the hooks the way Claude Code does. */
  async function started(checks: string, retries = 1) {
    const harnesses = create()
    const { id } = await harnesses.api.save(null, { ...INPUT, checks, retries, members: [MEMBER] })
    const { env, settings } = harnesses.launch(id, 't-1')
    const hook = (command: string, again: boolean, tasks: object[] = []) => spawnSync('sh', ['-c', command], {
      cwd: dir, encoding: 'utf8', input: JSON.stringify({ session_id: 'abcdefgh-1', stop_hook_active: again, background_tasks: tasks }),
      env: { ...process.env, ...env, CLAUDE_PROJECT_DIR: project, HIVE_SIGNAL_FILE: join(dir, 'signal') }
    })
    expect(hook(settings.start!, false).status).toBe(0)
    return { harnesses, stop: (again = false, tasks: object[] = []) => hook(settings.stop!, again, tasks), member: (again = false) => hook(settings.members!.stop, again, [{ id: 'a', type: 'subagent', status: 'running' }]), start: () => hook(settings.start!, false) }
  }
  beforeEach(() => {
    project = join(dir, 'shop')
    mkdirSync(project)
    git('init', '-q', '-b', 'main')
    writeFileSync(join(project, 'a.txt'), 'one\n')
    git('add', '.')
    git('commit', '-qm', 'first')
  })

  it('do not run for a turn that changed nothing', async () => {
    const { stop } = await started('touch ../ran; false')
    expect(stop().status).toBe(0)
    expect(existsSync(join(dir, 'ran'))).toBe(false)
    expect(signal()).toBe('done abcdefgh-1')
  })

  it('send it back with the output, and give up after the retries', async () => {
    const { stop } = await started('echo "a.txt is wrong"\nfalse\necho not reached')
    writeFileSync(join(project, 'a.txt'), 'two\n')
    const first = stop()
    expect(first.status).toBe(2)
    expect(first.stderr).toContain('a.txt is wrong')
    expect(first.stderr).not.toContain('not reached')
    expect(signal()).toBe('working abcdefgh-1')
    // It did nothing about it, which does not make it right.
    const second = stop(true)
    expect(second.status).toBe(0)
    expect(JSON.parse(second.stdout)).toHaveProperty('systemMessage')
    expect(signal()).toBe('done abcdefgh-1 failed')
    // An answer about it afterwards is not another change.
    expect(stop().status).toBe(0)
    expect(signal()).toBe('done abcdefgh-1')
  })

  it('wait for the subagents, that may be in the middle of a change', async () => {
    const { stop } = await started('test "$(cat a.txt)" = good')
    writeFileSync(join(project, 'a.txt'), 'half')
    expect(stop(false, [{ id: 'a', type: 'subagent', status: 'running' }]).status).toBe(0)
    expect(signal()).toBe('working abcdefgh-1')
    expect(stop().status).toBe(2)
  })

  it('send a member back first, and leave the lead what it could not fix', async () => {
    const { member, stop } = await started('test "$(cat a.txt)" = good')
    expect(member().status).toBe(0)
    writeFileSync(join(project, 'a.txt'), 'bad')
    expect(member().status).toBe(2)
    expect(signal()).toBe('working abcdefgh-1')
    expect(member(true).status).toBe(0)
    expect(stop().status).toBe(2)
    writeFileSync(join(project, 'a.txt'), 'good')
    expect(member().status).toBe(0)
    // What a member left right is not checked twice.
    expect(stop(true).status).toBe(0)
    expect(signal()).toBe('done abcdefgh-1 passed')
  })

  it('see new files, and pass once it is right', async () => {
    const { stop } = await started('test "$(cat new.txt)" = good')
    writeFileSync(join(project, 'new.txt'), 'bad')
    expect(stop().status).toBe(2)
    writeFileSync(join(project, 'new.txt'), 'good')
    expect(stop(true).status).toBe(0)
    expect(signal()).toBe('done abcdefgh-1 passed')
    expect(git('status', '--porcelain')).toBe('?? new.txt\n')
  })

  it('remember what was not checked when the conversation goes on later', async () => {
    const { start, stop, harnesses } = await started('false')
    writeFileSync(join(project, 'a.txt'), 'two\n')
    start()
    expect(stop().status).toBe(2)
    harnesses.forget('t-1')
    expect(readdirSync(join(dir, "it's here"))).toEqual(['checks.sh'])
  })

  it('always run without Git', async () => {
    rmSync(join(project, '.git'), { recursive: true })
    vi.stubEnv('GIT_CEILING_DIRECTORIES', dir)
    const { stop } = await started('true')
    expect(stop().status).toBe(0)
    expect(signal()).toBe('done abcdefgh-1 passed')
    vi.unstubAllEnvs()
  })
})

describe.skipIf(windows)('a terminal with a harness', () => {
  function app(spawned = async (_spec: SpawnSpec) => {}) {
    const binary = join(dir, 'claude')
    writeFileSync(binary, '#!/bin/sh\n')
    chmodSync(binary, 0o755)
    const settings = { ...DEFAULT_SETTINGS, agents: { ...DEFAULT_SETTINGS.agents, claude: { ...DEFAULT_SETTINGS.agents.claude, command: binary, args: ['--model', 'haiku'] }, opencode: { ...DEFAULT_SETTINGS.agents.opencode, command: join(dir, 'opencode') } } }
    const specs: SpawnSpec[] = []
    const logins = ['main', 'work', 'other']
    const env = Promise.resolve({ PATH: process.env['PATH'] ?? '', HOME: dir })
    const saved = new JsonFile(join(dir, 'harnesses.json'), parseHarnesses)
    const harnesses = create(saved)
    const store = new JsonFile(join(dir, 'state.json'), parseState)
    const talks = new JsonFile(join(dir, 'talks.json'), parseTalks)
    const terminals = new Terminals({
      store, talks, env, settings: () => settings, emit: () => {}, harnesses, signals: new AgentSignals(join(dir, 'signals')),
      agents: new Agents({ env, settings: () => settings, emit: () => {}, account: (_, asked) => { const id = asked && logins.includes(asked) ? asked : 'main'; return { id, env: { LOGIN: id } } } }),
      worktree: (id) => {
        if (id === 'w-gone') throw new HiveError('not-found', 'gone')
        return { id, projectId: 'p-1', path: dir } as Worktree
      },
      host: { ensure: async () => [], call: (async (method: string, spec: SpawnSpec) => (method === 'spawn' ? (specs.push(spec), await spawned(spec), { pid: 1 }) : { data: '', seq: 0 })) as never }
    })
    return { harnesses, terminals, specs, logins, talks, flush: () => (store.flush(), saved.flush(), talks.flush()) }
  }
  const open = { worktreeId: 'w-1', cols: 80, rows: 24, agentId: 'claude' as const }
  const settingsOf = (spec: SpawnSpec) => JSON.parse(spec.args[spec.args.indexOf('--settings') + 1]!)

  it('starts Claude Code with the role, and again after a restart', async () => {
    const { harnesses, terminals, specs, flush } = app()
    const { id: harnessId } = await harnesses.api.save(null, { ...INPUT, model: 'opus', canEdit: false, checks: 'npm test' })
    const info: TerminalInfo = await terminals.api.create({ ...open, harnessId, prompt: 'go' })
    expect(info).toMatchObject({ title: 'Backend', harness: { id: harnessId, name: 'Backend' } })
    const [spec] = specs
    // The last one counts, and the user's own arguments ask for another.
    expect(spec!.args[(spec!.args as string[]).lastIndexOf('--model') + 1]).toBe('opus')
    expect(spec!.args.at(-1)).toBe('go')
    expect(settingsOf(spec!)).toMatchObject({ permissions: { deny: ['Edit', 'Write', 'NotebookEdit'] } })
    expect(settingsOf(spec!).hooks.Stop).toHaveLength(1)
    expect(spec!.env['HIVE_HARNESS_CHECKS']).toBe('npm test')
    flush()

    const next = app()
    await next.terminals.restore()
    expect((await next.terminals.api.list())[0]!.harness).toEqual({ id: harnessId, name: 'Backend' })
    await next.terminals.api.attach(info.id)
    expect(settingsOf(next.specs[0]!)).toEqual(settingsOf(spec!))
  })

  it('uses its own account, also when it starts again, unless the user picks another', async () => {
    const { harnesses, terminals, specs, logins } = app()
    const { id: harnessId } = await harnesses.api.save(null, { ...INPUT, accountId: 'work' })
    const first = await terminals.api.create({ ...open, harnessId })
    expect(first.agent!.accountId).toBe('work')
    await terminals.api.create({ ...open, continueFrom: first.id })
    await terminals.api.create({ ...open, harnessId, accountId: 'other' })
    await harnesses.api.save(harnessId, INPUT)
    await terminals.api.create({ ...open, harnessId })
    expect(specs.map((s) => s.env['LOGIN'])).toEqual(['work', 'work', 'other', 'main'])

    // Never on another one in silence.
    await harnesses.api.save(harnessId, { ...INPUT, accountId: 'work' })
    logins.splice(1, 1)
    await expect(terminals.api.create({ ...open, harnessId })).rejects.toThrow('The account of Backend is no longer here')
    expect(specs).toHaveLength(4)
  })

  it('goes on with the last conversation of a bot, where it was and with the account it had', async () => {
    const { harnesses, terminals, specs, talks } = app()
    await terminals.restore()
    const { id } = await harnesses.api.save(null, INPUT)
    await expect(terminals.openHarness(id, null)).rejects.toMatchObject({ code: 'invalid' })
    // Pressed twice, it opens once.
    const [first, again] = await Promise.all([terminals.openHarness(id, 'w-1'), terminals.openHarness(id, 'w-1')])
    expect(again.id).toBe(first.id)
    expect((await terminals.openHarness(id, 'w-2')).id).toBe(first.id)
    expect(specs).toHaveLength(1)

    const say = (terminalId: string, text: string) => writeFileSync(join(dir, 'signals', terminalId), text)
    say(first.id, 'ready session-one')
    say(first.id, 'working session-one')
    await vi.waitFor(() => expect(talks.value[id]).toEqual({ worktreeId: 'w-1', sessionId: 'session-one', accountId: 'main' }))
    // Neither does what it does for a card or an automation.
    const { id: errand } = await terminals.api.create({ ...open, harnessId: id, task: true })
    say(errand, 'working session-task')
    await vi.waitFor(async () => expect((await terminals.api.list()).find((t) => t.id === errand)!.agent!.state).toBe('working'))
    expect(talks.value[id]!.sessionId).toBe('session-one')
    // Another one, where nobody wrote, takes nothing from it.
    const { id: silent } = await terminals.api.create({ ...open, harnessId: id })
    say(silent, 'ready session-two')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(talks.value[id]!.sessionId).toBe('session-one')
    expect((await terminals.openHarness(id, 'w-2')).id).toBe(first.id)

    for (const { id } of await terminals.api.list()) await terminals.api.close(id)
    mkdirSync(join(dir, '.claude', 'projects', 'x'), { recursive: true })
    writeFileSync(join(dir, '.claude', 'projects', 'x', 'session-one.jsonl'), '{}\n')
    const back = await terminals.openHarness(id, 'w-2')
    expect(back.worktreeId).toBe('w-1')
    expect(specs.at(-1)!.args).toEqual(expect.arrayContaining(['--resume', 'session-one']))
  })

  it('starts a bot again when its conversation or its worktree is gone', async () => {
    const { harnesses, terminals, specs, talks } = app()
    const { id } = await harnesses.api.save(null, INPUT)
    const opened = async () => {
      const info = await terminals.openHarness(id, 'w-2')
      await terminals.api.close(info.id)
      return { at: info.worktreeId, resumed: (specs.at(-1)!.args as string[]).includes('--resume') }
    }
    talks.set({ [id]: { worktreeId: 'w-1', sessionId: 'session-gone', accountId: null } })
    expect(await opened()).toEqual({ at: 'w-2', resumed: false })
    mkdirSync(join(dir, '.claude', 'projects', 'x'), { recursive: true })
    writeFileSync(join(dir, '.claude', 'projects', 'x', 'session-one.jsonl'), '{}\n')
    talks.set({ [id]: { worktreeId: 'w-gone', sessionId: 'session-one', accountId: null } })
    expect(await opened()).toEqual({ at: 'w-2', resumed: false })
    terminals.forgetTalk(id)
    expect(talks.value).toEqual({})
  })

  it('hears an agent that is done before Hive knows that it started', async () => {
    const { terminals } = app(async (spec) => {
      for (const said of ['working session-one', 'done session-one']) writeFileSync(spec.env['HIVE_SIGNAL_FILE']!, said)
      await new Promise((resolve) => setTimeout(resolve, 150))
    })
    await terminals.restore()
    const { id } = await terminals.api.create({ ...open, prompt: 'go' })
    await vi.waitFor(async () => expect((await terminals.api.list()).find((t) => t.id === id)!.agent!.state).toBe('done'))
  })

  it('leaves one without it as it was', async () => {
    const { terminals, specs } = app()
    expect(await terminals.api.create(open)).not.toHaveProperty('harness')
    expect(settingsOf(specs[0]!)).not.toHaveProperty('permissions')
    expect(specs[0]!.args).not.toContain('--append-system-prompt')
  })

  it('starts OpenCode 2 as a bot on a server of its own, and refuses an older one', async () => {
    const install = (version: string) => {
      writeFileSync(join(dir, 'opencode'), `#!/bin/sh\necho ${version}\n`)
      chmodSync(join(dir, 'opencode'), 0o755)
    }
    install('2.6.7')
    const first = app()
    const { id: harnessId } = await first.harnesses.api.save(null, { ...INPUT, agentId: 'opencode' })
    await first.terminals.api.create({ ...open, agentId: 'opencode', harnessId, prompt: 'go' })
    const [spec] = first.specs
    expect(spec!.args).toEqual(expect.arrayContaining(['--standalone', '--session', '--prompt', 'go']))
    expect(JSON.parse(spec!.env['OPENCODE_CONFIG_CONTENT']!).instructions).toHaveLength(1)
    await first.terminals.api.create({ ...open, agentId: 'opencode' })
    expect(first.specs[1]!.args).not.toContain('--standalone')
    expect(first.specs[1]!.env).not.toHaveProperty('OPENCODE_CONFIG_CONTENT')
    first.flush()

    install('1.9.0')
    const old = app()
    await expect(old.terminals.api.create({ ...open, agentId: 'opencode', harnessId })).rejects.toThrow('Bots need OpenCode 2')
    expect(old.specs).toHaveLength(0)
  })

  it('refuses another agent, and a project it is not for', async () => {
    const { harnesses, terminals, specs } = app()
    const { id } = await harnesses.api.save(null, INPUT)
    await expect(terminals.api.create({ ...open, agentId: 'codex', harnessId: id })).rejects.toThrow('Backend works with Claude Code')
    const own = await harnesses.api.save(null, { ...INPUT, projectId: 'p-1' })
    await terminals.api.create({ ...open, harnessId: own.id })
    const other = await harnesses.api.save(null, { ...INPUT, projectId: 'p-2' })
    await expect(terminals.api.create({ ...open, harnessId: other.id })).rejects.toMatchObject({ code: 'invalid' })
    await expect(terminals.api.create({ ...open, harnessId: 'gone' })).rejects.toMatchObject({ code: 'not-found' })
    expect(specs).toHaveLength(1)
  })
})
