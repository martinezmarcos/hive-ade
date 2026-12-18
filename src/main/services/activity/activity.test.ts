import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Activity, type RunningTerminal } from './activity'
import type { AgentProcess } from './processes'

const shell: RunningTerminal = { terminalId: 't', worktreeId: 'w', title: 'bash', pid: 1, agent: null }
const stamp = () => new Date().toISOString()
const use = (id: string, name: string, input: object) => JSON.stringify({ type: 'assistant', timestamp: stamp(), message: { content: [{ type: 'tool_use', id, name, input }] } }) + '\n'
const result = (id: string, text: string) => JSON.stringify({ type: 'user', timestamp: stamp(), message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } }) + '\n'

describe('activity', () => {
  let home: string
  let conversation: string
  let activity: Activity
  const write = vi.fn(async () => {})
  const emit = vi.fn()
  const status = (value: string) => writeFile(join(home, '.claude/sessions/7.json'), JSON.stringify({ sessionId: 'abc', cwd: '/my/app', name: 'Round totals', status: value }))
  const start = (terminals: RunningTerminal[], found: AgentProcess | null) =>
    (activity = new Activity({ home, emit, write, terminals: () => terminals, find: async () => found }))
  const claude: AgentProcess = { agent: 'claude', pid: 7, env: {}, files: [] }

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'hive-activity-'))
    conversation = join(home, '.claude/projects/-my-app/abc.jsonl')
    await mkdir(join(home, '.claude/sessions'), { recursive: true })
    await mkdir(join(home, '.claude/projects/-my-app/abc/subagents'), { recursive: true })
    await status('busy')
    await writeFile(conversation, use('a', 'Bash', { command: 'npm test', description: 'Run tests' }))
    vi.clearAllMocks()
  })
  afterEach(async () => {
    activity.dispose()
    await rm(home, { recursive: true, force: true })
  })

  it('finds an agent typed into a plain shell, and nothing in a shell without one', async () => {
    expect(await start([shell], claude).api.watch()).toMatchObject([{ id: 't', agent: 'claude', title: 'Round totals', state: 'working', steps: [{ title: 'Run tests' }] }])
    activity.dispose()
    expect(await start([shell], null).api.watch()).toEqual([])
  })
  it('follows the file as it grows, also when a line arrives in two parts', async () => {
    start([shell], claude)
    await activity.api.watch()
    const line = result('a', 'año ✓')
    const bytes = Buffer.from(line)
    const cut = bytes.indexOf(Buffer.from('ñ')) + 1
    await appendFile(conversation, bytes.subarray(0, cut))
    expect((await activity.api.watch())[0]!.steps[0]!.status).toBe('working')
    await appendFile(conversation, bytes.subarray(cut))
    expect((await activity.api.watch())[0]!.steps[0]).toMatchObject({ status: 'done', lines: [{ text: '$ npm test' }, { text: 'año ✓' }] })
  })
  it('answers an open question once, and types nothing when it closed', async () => {
    await appendFile(conversation, use('q', 'AskUserQuestion', { questions: [{ question: 'Own line?', options: [{ label: 'Yes' }, { label: 'No' }] }] }))
    start([shell], claude)
    expect((await activity.api.watch())[0]).toMatchObject({ state: 'needs-input', question: { id: 'q' } })
    await expect(activity.api.answer('t', 'q', 5)).rejects.toMatchObject({ code: 'invalid' })
    await activity.api.answer('t', 'q', 1)
    expect(write).toHaveBeenCalledExactlyOnceWith('t', '2')
    await appendFile(conversation, result('q', 'No'))
    await expect(activity.api.answer('t', 'q', 1)).rejects.toMatchObject({ code: 'invalid' })
    expect(write).toHaveBeenCalledTimes(1)
  })
  it('shows the subagents of this turn under their parent, and not the finished ones of before', async () => {
    const helper = async (name: string, meta: object) => {
      const base = join(home, '.claude/projects/-my-app/abc/subagents', name)
      await writeFile(`${base}.jsonl`, use('x', 'Read', { file_path: '/p/a.ts' }))
      await writeFile(`${base}.meta.json`, JSON.stringify(meta))
    }
    await appendFile(conversation, use('s', 'Agent', { description: 'Review', prompt: '' }))
    await helper('agent-new', { description: 'Review', toolUseId: 's' })
    await helper('agent-old', { description: 'Old', toolUseId: 'gone', finished: true })
    const [main, ...helpers] = await start([shell], claude).api.watch()
    expect(helpers).toMatchObject([{ parentId: main!.id, title: 'Review', state: 'working', steps: [{ title: 'Read a.ts' }] }])
  })
  it('gives the full output of a step', async () => {
    await appendFile(conversation, result('a', Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')))
    expect((await start([shell], claude).api.watch())[0]!.steps[0]).toMatchObject({ more: true })
    expect(await activity.api.log('t', 'a')).toHaveLength(31)
    await expect(activity.api.log('t', 'nope')).rejects.toMatchObject({ code: 'not-found' })
  })
  it('shows what a running command printed so far, unless two are the same', async () => {
    const output = join(home, 'out')
    await writeFile(output, 'one\ntwo\n')
    let commands = [{ text: 'bashcevalnpmtest', output }]
    activity = new Activity({ home, emit, write, terminals: () => [shell], find: async () => claude, commands: async () => commands })
    const step = async () => (await activity.api.watch())[0]!.steps[0]!
    expect(await step()).toMatchObject({ status: 'working', lines: [{ text: 'one' }, { text: 'two' }] })
    await appendFile(output, 'three\n')
    expect((await step()).lines.at(-1)).toMatchObject({ text: 'three' })
    expect((await activity.api.log('t', 'a')).map((l) => l.text)).toEqual(['$ npm test', 'one', 'two', 'three'])
    commands = [...commands, ...commands]
    expect((await step()).lines).toMatchObject([{ text: '$ npm test' }])
  })
  it('reads a Codex conversation and its subagent', async () => {
    const file = async (name: string, meta: object) => {
      const path = join(home, name)
      await writeFile(path, [{ type: 'session_meta', timestamp: stamp(), payload: meta }, { type: 'event_msg', timestamp: stamp(), payload: { type: 'task_started' } }].map((l) => JSON.stringify(l) + '\n').join(''))
      return path
    }
    const files = [
      await file('rollout-1.jsonl', { id: 'main', source: 'cli' }),
      await file('rollout-2.jsonl', { id: 'sub', source: { subagent: { thread_spawn: { parent_thread_id: 'main', agent_nickname: 'Hypatia' } } } })
    ]
    expect(await start([shell], { agent: 'codex', pid: 7, env: {}, files }).api.watch()).toMatchObject([
      { id: 't', agent: 'codex', state: 'working', parentId: null }, { title: 'Hypatia', parentId: 't', state: 'working' }
    ])
  })
})
