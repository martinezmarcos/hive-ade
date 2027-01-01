import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Project, StatsState } from '@shared/contract'
import { JsonFile } from '../json-file'
import { DatabaseSync } from 'node:sqlite'
import { newReaderState, readClaudeLine, readCodexLine } from './logs'
import { readOpenCode } from './opencode'
import { costOf, findPrice, pickPrices, Prices, type Table } from './prices'
import { dayOf, parseScan, parseStats, projectAt, Stats } from './stats'

const claudeReply = (id: string, request: string, usage: object, extra: object = {}) =>
  JSON.stringify({
    type: 'assistant', timestamp: '2026-12-10T15:00:00.000Z', sessionId: 'c1', cwd: '/work/shop', gitBranch: 'main', requestId: request,
    message: { id, model: 'claude-opus-5-5', usage, content: [] }, ...extra
  })
const codexLine = (type: string, payload: object, at = '2026-12-10T15:00:00.000Z') => JSON.stringify({ type, timestamp: at, payload })
const total = (input: number, cached: number, output: number) =>
  codexLine('event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } } })

describe('reading logs', () => {
  it('takes Claude usage with the hour-long cache writes apart', () => {
    const [found] = readClaudeLine(
      claudeReply('m1', 'r1', { input_tokens: 3, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 400, cache_creation: { ephemeral_1h_input_tokens: 300 } }),
      newReaderState()
    )
    expect(found?.key).toBe('m1:r1')
    expect(found?.spent).toMatchObject({ provider: 'claude', session: 'c1', folder: '/work/shop', branch: 'main', input: 3, output: 50, cacheRead: 1000, cacheWrite: 400, cacheWrite1h: 300 })
  })

  it('finds a pull request opened with gh, and not one only mentioned', () => {
    const state = newReaderState()
    const call = JSON.stringify({
      type: 'assistant', timestamp: '2026-12-10T15:00:00.000Z', cwd: '/work/shop',
      message: { content: [{ type: 'tool_use', id: 't1', input: { command: 'gh pr create --title x' } }] }
    })
    const result = (id: string) =>
      JSON.stringify({ type: 'user', timestamp: '2026-12-10T15:00:05.000Z', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'https://github.com/acme/shop/pull/7\n' }] } })
    readClaudeLine(call, state)
    expect(readClaudeLine(result('other'), state)).toEqual([])
    expect(readClaudeLine(result('t1'), state)).toEqual([{ opened: { url: 'https://github.com/acme/shop/pull/7', at: Date.parse('2026-12-10T15:00:05.000Z'), folder: '/work/shop', provider: 'claude', session: '' } }])
  })

  it('turns Codex running totals into what each turn added, cached input apart', () => {
    const state = newReaderState()
    readCodexLine(codexLine('session_meta', { id: 'x1', cwd: '/work/api', git: { branch: 'dev' } }), state)
    readCodexLine(codexLine('turn_context', { model: 'gpt-6-sol' }), state)
    expect(readCodexLine(total(1000, 600, 10), state)[0]?.spent).toMatchObject({ session: 'x1', model: 'gpt-6-sol', folder: '/work/api', branch: 'dev', input: 400, cacheRead: 600, output: 10 })
    // Reported again with nothing new.
    expect(readCodexLine(total(1000, 600, 10), state)).toEqual([])
    expect(readCodexLine(total(1500, 1000, 30), state)[0]?.spent).toMatchObject({ input: 100, cacheRead: 400, output: 20 })
  })
})

describe('OpenCode', () => {
  it('reads finished replies after the cursor, with its own cost, and waits for one still streaming', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hive-opencode-'))
    const path = join(dir, 'opencode.db')
    const db = new DatabaseSync(path)
    db.exec(`create table session_v2 (id text primary key, directory text not null, parent_id text);
      create table session_message (id text primary key, session_id text not null, type text not null, time_updated integer not null, data text not null);
      insert into session_v2 values ('s1', '/work/bot', null);`)
    const reply = (id: string, updated: number, completed: number | null) =>
      db.prepare('insert into session_message values (?, ?, ?, ?, ?)').run(id, 's1', 'assistant', updated, JSON.stringify({
        time: { created: updated - 5, completed }, model: { id: 'free-model' }, cost: 0.25,
        tokens: { input: 10, output: 5, reasoning: 2, cache: { read: 100, write: 1 } }
      }))
    reply('m1', 100, 100)
    reply('m2', 200, null)
    db.close()
    const read = await readOpenCode(path, 0)
    expect(read?.cursor).toBe(100)
    expect(read?.found).toEqual([{ key: 'opencode:m1', worked: { provider: 'opencode', session: 's1', at: 100, ms: 5 }, spent: expect.objectContaining({ provider: 'opencode', session: 's1', folder: '/work/bot', model: 'free-model', input: 10, output: 7, cacheRead: 100, cacheWrite: 1, reportedCost: 0.25 }) }])
    expect(await readOpenCode(join(dir, 'none.db'), 0)).toBeNull()
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('prices', () => {
  const table: Table = { 'claude-opus-5-5': [4e-6, 2e-5, 2e-7, 5e-6, 8e-6], 'gpt-6-sol': [2e-6, 1e-5, 2e-7, null, null] }

  it('finds a model named with a date, a context marker or a newer point release', () => {
    expect(findPrice(table, 'claude-opus-5-5-20261201')).toBe(table['claude-opus-5-5'])
    expect(findPrice(table, 'claude-opus-5-5[1m]')).toBe(table['claude-opus-5-5'])
    expect(findPrice(table, 'gpt-6.2-sol')).toBe(table['gpt-6-sol'])
    expect(findPrice(table, 'gpt-7-sol')).toBeNull()
  })

  it('charges hour-long cache writes at their own price', () => {
    const cost = costOf(table['claude-opus-5-5']!, { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 2e6, cacheWrite1h: 1e6 })
    expect(cost).toBeCloseTo(4 + 20 + 0.2 + 5 + 8)
  })

  it('keeps only the models agents use from the full list', () => {
    expect(Object.keys(pickPrices({ 'claude-opus-5-5': { input_cost_per_token: 1 }, 'bedrock/claude-x': { input_cost_per_token: 1 }, 'mistral-large': { input_cost_per_token: 1 } }))).toEqual(['claude-opus-5-5'])
  })
})

describe('the stats service', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

  function setup(conversations: { agentId: 'claude' | 'codex'; sessionId: string; accountId: string | null }[] = [], now = Date.now) {
    const root = mkdtempSync(join(tmpdir(), 'hive-stats-'))
    dirs.push(root)
    const home = join(root, 'home')
    const claudeDir = join(home, '.claude', 'projects', '-work-shop')
    mkdirSync(claudeDir, { recursive: true })
    const data = join(root, 'data')
    mkdirSync(join(data, 'accounts', 'a2'), { recursive: true })
    // A login Hive added links the same logs, which must count once.
    symlinkSync(join(home, '.claude', 'projects'), join(data, 'accounts', 'a2', 'projects'))
    const projects: Project[] = [{ id: 'p1', name: 'shop', path: '/work/shop', isGitRepo: true, color: null, collapsed: false, worktrees: [] }]
    const events: StatsState[] = []
    const prices = new Prices(join(data, 'prices.json'), async () => ({}))
    const stats = new Stats({
      store: new JsonFile(join(data, 'stats.json'), parseStats), scan: new JsonFile(join(data, 'stats-scan.json'), parseScan),
      prices, emit: (event, payload) => event === 'stats.changed' && events.push(payload as StatsState),
      projects: () => projects, projectOf: () => 'p1', conversations: () => conversations, accountsDir: join(data, 'accounts'), home, env: {}, now: () => now()
    })
    return { stats, data, home, log: join(claudeDir, 'c1.jsonl') }
  }

  it('tells what agents of OpenBot spent', async () => {
    const { stats, home, log } = setup()
    const usage = { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    const folder = join(home, 'OpenBot', 'Agents', 'ada')
    writeFileSync(log, claudeReply('m1', 'r1', usage) + '\n')
    writeFileSync(join(dirname(log), 'c2.jsonl'), JSON.stringify({ ...JSON.parse(claudeReply('m2', 'r2', usage)), sessionId: 'c2', cwd: folder }) + '\n')
    await stats.scan()
    const state = stats.state()
    expect(state.spend.map((row) => [row.folder === folder, row.openbot]).sort()).toEqual([[false, false], [true, true]])
    expect(state.sessions.filter((s) => s.openbot).map((s) => s.id)).toEqual(['c2'])
    expect(state.activity.map((row) => row.openbot).sort()).toEqual([false, true])
  })

  it('counts each reply once across reads, links and repeated lines, and only whole lines', async () => {
    const { stats, log } = setup([{ agentId: 'claude', sessionId: 'c1', accountId: 'a2' }])
    const usage = { input_tokens: 10, output_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    writeFileSync(log, claudeReply('m1', 'r1', usage) + '\n' + claudeReply('m1', 'r1', usage) + '\n' + claudeReply('m2', 'r2', usage).slice(0, 40))
    await stats.scan()
    expect(stats.state().spend.map((r) => r.output)).toEqual([1_000_000])
    appendFileSync(log, claudeReply('m2', 'r2', usage).slice(40) + '\n')
    await stats.scan()
    const [row] = stats.state().spend
    expect(row).toMatchObject({ day: dayOf(Date.parse('2026-12-10T15:00:00.000Z')), accountId: 'a2', projectId: 'p1', output: 2_000_000, messages: 2 })
    // Two million output tokens of Opus 5.5 at $20 a million.
    expect(row!.cost).toBeCloseTo(40, 2)
    expect(stats.state().sessions).toHaveLength(1)
    stats.dispose()
  })

  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  const at = (minutes: number) => ({ timestamp: new Date(Date.parse('2026-12-10T15:00:00.000Z') + minutes * 60_000).toISOString() })
  const user = (minutes: number, content: unknown) => JSON.stringify({ type: 'user', ...at(minutes), sessionId: 'c1', cwd: '/work/shop', message: { role: 'user', content } })
  const tool = [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]
  // 1 + 2 + 3 minutes of work; an hour waiting for the user and 30 minutes of silence are not.
  const conversation = [
    user(0, 'go'), claudeReply('m1', 'r1', usage, at(1)), user(3, tool), claudeReply('m2', 'r2', usage, at(6)),
    user(66, 'more'), claudeReply('m3', 'r3', usage, at(96)), claudeReply('h1', 'r4', usage, { ...at(99), isSidechain: true })
  ].join('\n') + '\n'

  it('counts agents run anywhere from their logs, without waits, forks or helpers', async () => {
    const { stats, log, home } = setup()
    writeFileSync(log, conversation)
    writeFileSync(join(dirname(log), 'fork.jsonl'), conversation.replaceAll('"c1"', '"fork"'))
    const codex = join(home, '.codex', 'sessions')
    mkdirSync(codex, { recursive: true })
    const session = (id: string, source: unknown) =>
      [codexLine('session_meta', { id, cwd: '/work/shop', source }), codexLine('turn_context', { model: 'gpt-6-sol' }), codexLine('event_msg', { type: 'task_started' }),
        total(10, 0, 5), codexLine('event_msg', { type: 'task_complete' }, at(4).timestamp)].join('\n') + '\n'
    writeFileSync(join(codex, 'a.jsonl'), session('x1', 'cli'))
    writeFileSync(join(codex, 'b.jsonl'), session('x2', { subagent: { other: 'guardian' } }))
    await stats.scan()
    const { activity } = stats.state()
    expect(activity).toHaveLength(2)
    expect(activity).toContainEqual(expect.objectContaining({ agentId: 'claude', projectId: 'p1', agentsStarted: 1, workMs: 6 * 60_000 }))
    expect(activity).toContainEqual(expect.objectContaining({ agentId: 'codex', agentsStarted: 1, workMs: 4 * 60_000 }))
    stats.dispose()
  })

  it('times logs an older version already read, once, without counting their tokens again', async () => {
    const { stats, log, data, home } = setup()
    writeFileSync(log, conversation)
    const codex = join(home, '.codex', 'sessions')
    mkdirSync(codex, { recursive: true })
    const codexLog = join(codex, 'a.jsonl')
    writeFileSync(codexLog, [codexLine('session_meta', { id: 'x1', cwd: '/work/shop' }), codexLine('turn_context', { model: 'gpt-6-sol' }),
      codexLine('event_msg', { type: 'task_started' }), total(10, 0, 5), ''].join('\n'))
    await stats.scan()
    stats.dispose()
    const before = stats.state()

    // As 0.1.7 left them.
    const [storePath, scanPath] = [join(data, 'stats.json'), join(data, 'stats-scan.json')]
    const { work: _work, timed: _timed, ...store } = JSON.parse(readFileSync(storePath, 'utf8'))
    for (const s of Object.values<Record<string, unknown>>(store.sessions)) delete s.helper
    writeFileSync(storePath, JSON.stringify(store))
    const scan = JSON.parse(readFileSync(scanPath, 'utf8'))
    for (const { reader } of Object.values<{ reader: Record<string, unknown> }>(scan.files))
      for (const key of ['lastAt', 'workMs', 'lastKey', 'helperFile', 'helperSession']) delete reader[key]
    writeFileSync(scanPath, JSON.stringify(scan))

    const next = new Stats({
      store: new JsonFile(storePath, parseStats), scan: new JsonFile(scanPath, parseScan), prices: new Prices(join(data, 'prices.json'), async () => ({})),
      emit: () => {}, projects: () => [], projectOf: () => null, conversations: () => [], accountsDir: join(data, 'accounts'), home, env: {}
    })
    // The turn that was open when the old version stopped reading ends now.
    appendFileSync(codexLog, codexLine('event_msg', { type: 'task_complete' }, at(4).timestamp) + '\n')
    await next.scan()
    await next.scan()
    const after = next.state()
    expect(after.spend.map((r) => [r.provider, r.output, r.messages])).toEqual(before.spend.map((r) => [r.provider, r.output, r.messages]))
    expect(Object.fromEntries(after.activity.map((a) => [a.agentId, [a.agentsStarted, a.workMs / 60_000]]))).toEqual({ claude: [1, 6], codex: [1, 4] })
    next.dispose()
  })

  it('watches agents without logs, and leaves the others to theirs', () => {
    let now = Date.now()
    const { stats } = setup([], () => now)
    const info = (state: 'starting' | 'working' | 'done', agentId: 'antigravity' | 'claude' = 'antigravity') =>
      ({ id: agentId, worktreeId: 'w1', title: '', cwd: '', cols: 80, rows: 24, exitCode: null, shellAgent: null, shellAccountId: null, agent: { id: agentId, state, accountId: null, since: now } }) as const
    stats.terminalChanged(info('starting', 'claude'))
    stats.terminalChanged(info('starting'))
    now += 1000
    stats.terminalChanged(info('working'))
    now += 60_000
    stats.terminalChanged(info('done'))
    expect(stats.state().activity).toEqual([expect.objectContaining({ projectId: 'p1', agentId: 'antigravity', accountId: null, agentsStarted: 1 })])
    expect(stats.state().activity[0]!.workMs).toBe(60_000)
    stats.dispose()
  })
})

describe('placing folders', () => {
  it('picks the deepest project and respects folder boundaries', () => {
    const p = (id: string, path: string): Project => ({ id, name: id, path, isGitRepo: true, color: null, collapsed: false, worktrees: [] })
    const projects = [p('outer', '/code'), p('inner', '/code/shop')]
    expect(projectAt(projects, '/code/shop/src')).toBe('inner')
    expect(projectAt(projects, '/code/shopping')).toBe('outer')
    expect(projectAt(projects, '/elsewhere')).toBeNull()
  })
})
