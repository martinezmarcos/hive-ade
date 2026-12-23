import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type AccountUsage, type AgentState, type SignInState, type TerminalInfo } from '@shared/contract'
import { Accounts, parseAccounts } from './accounts/accounts'
import { parseReset, parseUsage, readMeters } from './accounts/claude'
import { readLimits } from './accounts/codex'
import { AgentSignals, type Signal } from './agent-signals'
import { Attention, type Notice } from './attention'
import { createEvents } from './events'
import { JsonFile } from './json-file'

let dir: string
beforeEach(() => void (dir = realpathSync(mkdtempSync(join(tmpdir(), 'hive-accounts-')))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Stands in for `claude`: the login is a file in its config folder, as with the real one. */
const FAKE_CLAUDE = `#!/bin/sh
where="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
case "$1 $2" in
  'auth status') if [ -f "$where/login" ]; then printf '{"loggedIn":true,"email":"%s","subscriptionType":"max","orgId":"%s"}' "$(cat "$where/login")" "$(cat "$where/org" 2>/dev/null || echo own)"; else echo '{"loggedIn":false}'; exit 1; fi ;;
  'auth login') echo 'Visit: https://claude.ai/oauth?x=1 now'; [ -f "$HOME/refuse" ] && exit 1; [ -f "$HOME/wait" ] && exec sleep 30; echo new@example.com > "$where/login" ;;
  'auth logout') rm -f "$where/login" ;;
  '-p --input-format') [ -f "$HOME/meters" ] && read -r request && cat "$HOME/meters" ;;
  '-p /usage') printf '{"result":"Current session: 5%% used · resets 11:50pm (X)\\\\nCurrent week (all models): 80%% used"}' ;;
esac
`
function start() {
  const home = join(dir, 'home')
  mkdirSync(join(home, '.claude', 'skills'), { recursive: true })
  if (!existsSync(join(home, '.claude', 'login'))) writeFileSync(join(home, '.claude', 'login'), 'me@example.com')
  writeFileSync(join(home, '.claude', '.credentials.json'), 'secret')
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ oauthAccount: { id: 1 }, mcpServers: { a: {} } }))
  const file = join(dir, 'claude')
  writeFileSync(file, FAKE_CLAUDE)
  chmodSync(file, 0o755)
  const env = { HOME: home, PATH: process.env['PATH'] ?? '' }
  const { emit, on } = createEvents()
  const store = new JsonFile(join(dir, 'accounts.json'), parseAccounts)
  const world = { used: '' }
  const service = new Accounts({
    store, dir: join(dir, 'accounts'), env: Promise.resolve(env), settings: () => DEFAULT_SETTINGS, emit, open: () => {},
    locate: async (id) => {
      if (id !== 'claude') throw new Error('not installed')
      return { file, env }
    },
    inUse: (id) => id === world.used
  })
  const phases: SignInState[] = []
  on('accounts.signIn', ({ state }) => phases.push(state))
  let usage: AccountUsage[] = []
  on('usage.changed', (next) => (usage = next))
  return { service, api: service.accounts, store, home, phases, world, usage: () => usage }
}
const ended = (phases: SignInState[]) => vi.waitFor(() => expect(phases.at(-1)?.phase).toMatch(/done|failed|cancelled/), 5000)

describe.skipIf(process.platform === 'win32')('accounts', () => {
  it('shows the login of the CLI, and hides providers that are not installed', async () => {
    const { api } = start()
    expect(await api.list()).toEqual([
      { id: 'system-claude', provider: 'claude', label: 'me@example.com', email: 'me@example.com', plan: 'Max', kind: 'system', active: true, status: 'signed-in' }
    ])
  })
  it('keeps a second login apart, shares the setup without credentials, and starts agents with it once chosen', async () => {
    const { api, service, phases, store, home } = start()
    await api.list()
    const { signInId } = await api.startSignIn('claude')
    await ended(phases)
    expect(phases.map((p) => p.phase)).toEqual(['waiting-browser', 'done'])
    const folder = join(dir, 'accounts', signInId)
    expect(lstatSync(join(folder, 'skills')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(folder, '.credentials.json'))).toBe(false)
    expect(JSON.parse(readFileSync(join(folder, '.claude.json'), 'utf8'))).toEqual({ hasCompletedOnboarding: true, mcpServers: { a: {} } })
    expect(readFileSync(join(home, '.claude', 'login'), 'utf8')).toBe('me@example.com')

    expect(service.forAgent('claude', null)).toEqual({ id: 'system-claude', env: {} })
    await api.setActive(signInId)
    expect(service.forAgent('claude', null)).toEqual({ id: signInId, env: { CLAUDE_CONFIG_DIR: folder } })
    // A terminal that already had an account stays on it, until the account is gone.
    expect(service.forAgent('claude', 'system-claude')!.id).toBe('system-claude')
    expect(service.forAgent('claude', 'claude-gone')!.id).toBe(signInId)
    expect(service.forAgent('opencode', null)).toBeNull()
    // An agent typed into a shell uses the same one, and tells which it was given.
    const base = { HOME: home }
    expect(service.forShell(base)).toMatchObject({ CLAUDE_CONFIG_DIR: folder, HIVE_CLAUDE_CONFIG_DIR: folder })
    expect(service.prefix('claude', base)).toEqual([`CLAUDE_CONFIG_DIR=${folder}`, `HIVE_CLAUDE_CONFIG_DIR=${folder}`])
    expect(service.accountAt('claude', { CLAUDE_CONFIG_DIR: `${folder}/` }, base)).toBe(signInId)
    expect(service.accountAt('claude', {}, base)).toBe('system-claude')
    expect(service.accountAt('claude', { CLAUDE_CONFIG_DIR: join(home, '.claude') }, base)).toBe('system-claude')
    expect(service.accountAt('claude', { CLAUDE_CONFIG_DIR: join(home, '.claude-work') }, base)).toBeNull()
    await api.setActive('system-claude')
    expect(service.forShell(base)).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(service.prefix('claude', base)).toEqual(['-u', 'CLAUDE_CONFIG_DIR', '-u', 'HIVE_CLAUDE_CONFIG_DIR'])
    await api.setActive(signInId)
    store.flush()
    expect(await start().api.list()).toMatchObject([{ active: false }, { id: signInId, email: 'new@example.com', active: true }])
  })
  it('lets agents of every login find each other, also in logins made before that', async () => {
    const { api, service, phases, home } = start()
    await api.list()
    const { signInId } = await api.startSignIn('claude')
    await ended(phases)
    const own = join(home, '.claude', 'sessions')
    const theirs = join(dir, 'accounts', signInId, 'sessions')
    expect(realpathSync(theirs)).toBe(own)
    // An older Hive left a folder apart, with an agent that still runs.
    rmSync(theirs)
    mkdirSync(theirs)
    writeFileSync(join(theirs, '7.json'), 'theirs')
    writeFileSync(join(own, '8.json'), 'own')
    service.start()
    await vi.waitFor(() => expect(realpathSync(theirs)).toBe(own))
    expect(readFileSync(join(own, '7.json'), 'utf8')).toBe('theirs')
    expect(readFileSync(join(theirs, '8.json'), 'utf8')).toBe('own')
    await api.remove(signInId)
    expect(existsSync(join(own, '7.json'))).toBe(true)
    service.dispose()
  })
  it('changes the login of a shell that is already open, but not one the user names', async () => {
    const { api, service, phases, home } = start()
    const base = { HOME: home, PATH: `${dir}:${process.env['PATH']}` }
    service.start()
    await api.list()
    const env = { ...base, ...service.forShell(base) }
    const who = (line: string) => execFileSync('bash', ['-c', line], { env, encoding: 'utf8' })
    const asked = "claude auth status"
    expect(who(asked)).toContain('me@example.com')
    const { signInId } = await api.startSignIn('claude')
    await ended(phases)
    await api.setActive(signInId)
    expect(who(asked)).toContain('new@example.com')
    expect(who(`shopt -s expand_aliases\nalias c=claude\nc auth status`)).toContain('new@example.com')
    expect(who(`CLAUDE_CONFIG_DIR='${join(home, '.claude')}' ${asked}`)).toContain('me@example.com')
    await api.setActive('system-claude')
    expect(who(asked)).toContain('me@example.com')
    service.dispose()
  })
  it('removes a login it made, never the shared setup nor the one of the CLI', async () => {
    const { api, phases, world, home } = start()
    await api.list()
    const { signInId } = await api.startSignIn('claude')
    await ended(phases)
    await api.setActive(signInId)
    world.used = signInId
    await expect(api.remove(signInId)).rejects.toMatchObject({ code: 'conflict' })
    world.used = ''
    await api.remove(signInId)
    expect(existsSync(join(dir, 'accounts', signInId))).toBe(false)
    expect(existsSync(join(home, '.claude', 'skills'))).toBe(true)
    expect(await api.list()).toMatchObject([{ id: 'system-claude', active: true }])
    await expect(api.remove('system-claude')).rejects.toMatchObject({ code: 'invalid' })
  })
  it('does not add an account that is already there, but does add another plan of the same email', async () => {
    const { api, phases, home } = start()
    await api.list()
    writeFileSync(join(home, '.claude', 'login'), 'New@example.com')
    const again = await api.startSignIn('claude')
    await ended(phases)
    expect(phases.at(-1)).toMatchObject({ phase: 'failed', message: expect.stringContaining('already here') })
    expect(existsSync(join(dir, 'accounts', again.signInId))).toBe(false)
    expect(await api.list()).toHaveLength(1)
    writeFileSync(join(home, '.claude', 'org'), 'team')
    await vi.waitFor(() => api.startSignIn('claude'))
    await vi.waitFor(() => expect(phases.at(-1)?.phase).toBe('done'), 5000)
    expect(await api.list()).toHaveLength(2)
  })
  it('leaves nothing behind when a sign-in fails or is cancelled', async () => {
    const { api, phases, home } = start()
    await api.list()
    writeFileSync(join(home, 'refuse'), '')
    const failed = await api.startSignIn('claude')
    await ended(phases)
    expect(phases.at(-1)).toMatchObject({ phase: 'failed' })
    rmSync(join(home, 'refuse'))
    writeFileSync(join(home, 'wait'), '')
    const waiting = await vi.waitFor(() => api.startSignIn('claude'))
    await expect(api.startSignIn('claude')).rejects.toMatchObject({ code: 'conflict' })
    await api.cancelSignIn(waiting.signInId)
    await ended(phases)
    await vi.waitFor(() => expect(phases.at(-1)!.phase).toBe('cancelled'))
    expect(existsSync(join(dir, 'accounts', waiting.signInId))).toBe(false)
    expect(existsSync(join(dir, 'accounts', failed.signInId))).toBe(false)
    expect(await api.list()).toHaveLength(1)
  })
  it('prefers the meters of Claude over its text', async () => {
    const { service, home, usage } = start()
    const answer = (response: object) =>
      writeFileSync(join(home, 'meters'), `{"type":"system"}\n${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'usage', response } })}\n`)
    answer({ rate_limits_available: true, rate_limits: { limits: [{ kind: 'session', percent: 44, resets_at: '2026-12-16T23:00:00Z', scope: null }] } })
    await service.usage.refresh()
    expect(usage()).toMatchObject([{ status: 'ok', windows: [{ id: '5h', usedPercent: 44, resetsAt: Date.UTC(2026, 11, 16, 23) }] }])
    answer({ rate_limits_available: false, rate_limits: null })
    await service.usage.refresh()
    expect(usage()).toMatchObject([{ status: 'unavailable', message: 'This login has no plan limits.' }])
  })
  it('names the meters of a model, and skips the ones it cannot name', () => {
    const meter = (kind: string, scope: unknown) => ({ kind, percent: 12, resets_at: null, scope })
    expect(readMeters({ limits: [meter('weekly_all', null), meter('weekly_scoped', { model: { id: 'x', display_name: 'Opus' } }), meter('mystery', null)] })).toEqual([
      { id: 'week', label: 'Week', usedPercent: 12, resetsAt: null },
      { id: 'week-opus', label: 'Week (Opus)', usedPercent: 12, resetsAt: null }
    ])
  })
  it('reads usage, and says so when signed out', async () => {
    const { service, home, usage } = start()
    await service.usage.refresh()
    expect(usage()).toMatchObject([{ accountId: 'system-claude', status: 'ok', windows: [{ id: '5h', usedPercent: 5 }, { id: 'week', usedPercent: 80 }] }])
    rmSync(join(home, '.claude', 'login'))
    await service.usage.refresh()
    expect(usage()).toMatchObject([{ status: 'unavailable', windows: [] }])
  })
})

describe('reading limits', () => {
  it('understands what Claude Code prints', () => {
    const now = new Date(2026, 11, 15, 20, 0).getTime()
    const text = [
      'You are currently using your subscription', '',
      'Current session: 5% used · 39m of 5h · resets Dec 16, 12:50am (America/Argentina/Buenos_Aires)',
      'Current week (all models): 80% used · day 7 of 7 · resets Jan 2, 12pm (X)',
      'Current week (Opus): 12% used', '  48%  Start fresh when you switch tasks'
    ].join('\n')
    expect(parseUsage(text, now)).toEqual([
      { id: '5h', label: '5h', usedPercent: 5, resetsAt: new Date(2026, 11, 16, 0, 50).getTime() },
      { id: 'week', label: 'Week', usedPercent: 80, resetsAt: new Date(2027, 0, 2, 12, 0).getTime() },
      { id: 'week-opus', label: 'Week (Opus)', usedPercent: 12, resetsAt: null }
    ])
    expect(parseReset('1am (X)', now)).toBe(new Date(2026, 11, 16, 1, 0).getTime())
  })
  it('names the windows of Codex by their length, the main limit first', () => {
    const window = (usedPercent: number, windowDurationMins: number) => ({ usedPercent, windowDurationMins, resetsAt: 100 })
    const main = { primary: window(4, 300), secondary: window(1, 10_080) }
    expect(readLimits({ rateLimits: main, rateLimitsByLimitId: { spark: { limitName: 'Spark', primary: window(9, 1440), secondary: null }, codex: main } })).toEqual([
      { id: '5h', label: '5h', usedPercent: 4, resetsAt: 100_000 },
      { id: 'week', label: 'Week', usedPercent: 1, resetsAt: 100_000 },
      { id: 'spark-1d', label: '1d (Spark)', usedPercent: 9, resetsAt: 100_000 }
    ])
  })
})

describe('agent state', () => {
  it('runs as a real hook, and keeps what was said while Hive was closed', async () => {
    const { execFileSync } = await import('node:child_process')
    const signals = new AgentSignals(dir)
    const { hooks } = JSON.parse(signals.args('claude')[1]!) as { hooks: Record<string, { hooks: { command: string }[] }[]> }
    const fire = (event: string, terminal: string, more = '') =>
      execFileSync(process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/sh', ['-c', hooks[event]![0]!.hooks[0]!.command], {
        env: { PATH: process.env['PATH'], ...signals.env(terminal) }, input: '{"session_id":"abcd-1234","tool_input":{"x":"\\"session_id\\":\\"evil-0000\\""}' + more + '}'
      })
    fire('Stop', 't-1')
    const heard: Signal[] = []
    signals.watch(['t-1', 't-none'], (signal) => heard.push(signal))
    expect(heard).toEqual([{ terminalId: 't-1', state: 'done', sessionId: 'abcd-1234', checks: null }])
    fire('PermissionRequest', 't-2')
    await vi.waitFor(() => expect(heard.at(-1)).toEqual({ terminalId: 't-2', state: 'needs-input', sessionId: 'abcd-1234', checks: null }))
    // It ended its turn, but not its work. Text that looks the same, or a server left running, is not that.
    const tasks = (type: string) => `,"background_tasks":[{"id":"a","type":"${type}","status":"running"}]`
    fire('Stop', 't-3', tasks('subagent'))
    await vi.waitFor(() => expect(heard.at(-1)).toMatchObject({ terminalId: 't-3', state: 'working', sessionId: 'abcd-1234' }))
    for (const more of [tasks('shell'), ',"background_tasks":[]', `,"last_assistant_message":${JSON.stringify(tasks('subagent'))}`]) {
      fire('Stop', 't-3', more)
      await vi.waitFor(() => expect(heard.at(-1)).toMatchObject({ terminalId: 't-3', state: 'done' }))
      fire('UserPromptSubmit', 't-3')
      await vi.waitFor(() => expect(heard.at(-1)).toMatchObject({ terminalId: 't-3', state: 'working' }))
    }
    signals.forget('t-2')
    expect(existsSync(join(dir, 't-2'))).toBe(false)
    signals.dispose()
  })
  it('tells a question of Codex from the end of a turn', () => {
    const signals = new AgentSignals(dir)
    expect(signals.fromNotice('codex', 'Approval requested: npm test')).toBe('needs-input')
    expect(signals.fromNotice('codex', 'All tests pass now.')).toBe('done')
    expect(signals.fromNotice('opencode', 'Approval requested')).toBeNull()
  })
  it('notifies once per change, and only when the user is elsewhere', () => {
    const shown: Notice[] = []
    const awake: boolean[] = []
    const world = { focused: false }
    const info = (state: AgentState) => ({ id: 't', worktreeId: 'w', title: 'Fix cart', agent: { id: 'claude', state } }) as TerminalInfo
    const settings = { ...DEFAULT_SETTINGS, general: { ...DEFAULT_SETTINGS.general, keepAwakeWhileWorking: true } }
    const attention = new Attention(
      { settings: () => settings, focused: () => world.focused, nameOf: () => 'Claude Code', placeOf: () => 'main', show: (n) => shown.push(n), keepAwake: (on) => awake.push(on) },
      [info('done')]
    )
    attention.changed(info('done'))
    attention.changed(info('working'))
    attention.changed(info('needs-input'))
    attention.changed(info('needs-input'))
    expect(shown).toEqual([{ terminalId: 't', worktreeId: 'w', title: 'Claude Code needs you', body: 'Fix cart · main', silent: true }])
    world.focused = true
    attention.changed(info('working'))
    attention.changed(info('done'))
    expect(shown).toHaveLength(1)
    expect(awake).toEqual([true, false, true, false])
  })
})
