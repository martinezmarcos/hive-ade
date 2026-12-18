import { describe, expect, it } from 'vitest'
import { newTurn, readClaudeStep, readCodexStep, textLines, type Turn } from './steps'

const at = (second: number) => new Date(1_700_000_000_000 + second * 1000).toISOString()
const use = (second: number, id: string, name: string, input: unknown) =>
  JSON.stringify({ type: 'assistant', timestamp: at(second), message: { content: [{ type: 'tool_use', id, name, input }] } })
const result = (second: number, id: string, content: unknown, extra: object = {}, is_error = false) =>
  JSON.stringify({ type: 'user', timestamp: at(second), message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] }, ...extra })
const prompt = (second: number, content: string, extra: object = {}) => JSON.stringify({ type: 'user', timestamp: at(second), message: { content }, ...extra })
const read = (lines: string[], full = false): Turn => {
  const turn = newTurn()
  for (const line of lines) readClaudeStep(line, turn, full)
  return turn
}

describe('steps of a Claude turn', () => {
  it('shows a command while it runs, then how it ended and how long it took', () => {
    const start = use(0, 'a', 'Bash', { command: 'npm test', description: 'Run tests' })
    expect(read([start]).steps[0]).toMatchObject({ title: 'Run tests', status: 'working', endedAt: null, lines: [{ text: '$ npm test' }] })
    const step = read([start, result(4, 'a', '\x1b[32mpass\x1b[0m one\n\npass two')]).steps[0]!
    expect(step).toMatchObject({ status: 'done', lines: [{ text: '$ npm test' }, { text: 'pass one' }, { text: 'pass two' }] })
    expect(step.endedAt! - step.startedAt).toBe(4000)
  })
  it('keeps the last six lines and says there are more, and the full log has them all', () => {
    const lines = [use(0, 'a', 'Bash', { command: 'x' }), result(1, 'a', Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n'))]
    expect(read(lines).steps[0]).toMatchObject({ more: true })
    expect(read(lines).steps[0]!.lines.map((l) => l.text)).toEqual([14, 15, 16, 17, 18, 19].map((i) => `line ${i}`))
    expect(read(lines, true).steps[0]!.lines).toHaveLength(21)
  })
  it('shows the patch of an edit, and the reason of a failure', () => {
    const edit = use(0, 'a', 'Edit', { file_path: '/p/totals.ts', old_string: 'old', new_string: 'new' })
    const patch = { toolUseResult: { structuredPatch: [{ lines: [' same', '-old', '+new'] }] } }
    expect(read([edit, result(1, 'a', 'updated', patch)]).steps[0]).toMatchObject({
      title: 'Edit totals.ts', lines: [{ kind: 'text' }, { kind: 'remove', text: '-old' }, { kind: 'add', text: '+new' }]
    })
    expect(read([edit, result(1, 'a', 'String not found', {}, true)]).steps[0]).toMatchObject({ status: 'failed', lines: [{ text: 'String not found' }] })
  })
  it('starts over with a prompt, but not with what Claude Code writes by itself', () => {
    const step = use(0, 'a', 'Bash', { command: 'x' })
    expect(read([step, prompt(1, 'now do this')]).steps).toEqual([])
    expect(read([step, prompt(1, '<task-notification>done</task-notification>')]).steps).toHaveLength(1)
    expect(read([step, prompt(1, 'summary', { isCompactSummary: true })]).steps).toHaveLength(1)
    expect(read([step, prompt(1, '[Request interrupted by user]')]).steps[0]).toMatchObject({ status: 'stopped' })
  })
  it('holds a question until it is answered, and only offers answers one key can give', () => {
    const one = { question: 'Own line?', options: [{ label: 'Yes' }, { label: 'No' }] }
    const ask = use(0, 'q', 'AskUserQuestion', { questions: [one] })
    expect(read([ask]).question).toMatchObject({ id: 'q', text: 'Own line?', answerable: true })
    expect(read([ask, result(5, 'q', 'Yes')]).question).toBeNull()
    expect(read([use(0, 'q', 'AskUserQuestion', { questions: [one, one] })]).question).toMatchObject({ answerable: false })
    expect(read([use(0, 'q', 'AskUserQuestion', { questions: [{ ...one, multiSelect: true }] })]).question).toMatchObject({ answerable: false })
  })
  it('lists what comes next only when the agent did, and survives broken lines', () => {
    expect(read([use(0, 't', 'TodoWrite', { todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }] })])).toMatchObject({ next: ['B'], steps: [] })
    expect(read(['{"type":"user"', '', '{"type":"assistant"}'])).toEqual(newTurn())
  })
  it('follows the task list, which outlives the turn', () => {
    const create = (id: string, subject: string) => [use(0, `c${id}`, 'TaskCreate', { subject }), result(0, `c${id}`, 'created', { toolUseResult: { task: { id, subject } } })]
    const lines = [...create('1', 'A'), ...create('2', 'B'), ...create('3', 'C'), use(1, 'u', 'TaskUpdate', { taskId: '1', status: 'in_progress' })]
    expect(read(lines)).toMatchObject({ next: ['B', 'C'], steps: [] })
    const later = [...lines, prompt(2, 'go on'), use(3, 'v', 'TaskUpdate', { taskId: '2', status: 'completed' })]
    expect(read(later).next).toEqual(['C'])
    expect(read([...later, use(4, 'w', 'TaskUpdate', { taskId: '3', status: 'deleted' })]).next).toEqual([])
  })
  it('keeps what a progress bar ended as', () => {
    expect(textLines('10%\r50%\r100%\nok').map((l) => l.text)).toEqual(['100%', 'ok'])
  })
})

describe('steps of a Codex turn', () => {
  const line = (second: number, payload: object) => JSON.stringify({ type: 'event_msg', timestamp: at(second), payload })
  const codex = (lines: string[]): Turn => {
    const turn = newTurn()
    for (const l of lines) readCodexStep(l, turn)
    return turn
  }
  const call = line(1, { type: 'custom_tool_call', call_id: 'c', input: 'const r = await tools.exec_command({cmd:"npm test",workdir:"/p"})' })
  const item = (id: string, status: string) => line(3, {
    type: 'item_completed', started_at_ms: 1000, completed_at_ms: 3500,
    item: { type: 'CommandExecution', id, command: ['/usr/bin/bash', '-lc', 'npm test'], status, aggregated_output: 'ok\n', exit_code: 0 }
  })
  it('shows a call while it runs and only its result afterwards', () => {
    expect(codex([line(0, { type: 'task_started' }), call])).toMatchObject({ active: true, steps: [{ title: 'npm test', status: 'working' }] })
    const turn = codex([line(0, { type: 'task_started' }), call, item('i', 'completed'), line(4, { type: 'custom_tool_call_output', call_id: 'c' })])
    expect(turn.steps).toHaveLength(1)
    expect(turn.steps[0]).toMatchObject({ id: 'i', status: 'done', startedAt: 1000, endedAt: 3500, lines: [{ text: '$ npm test' }, { text: 'ok' }] })
  })
  it('tells a failed command and an interrupted turn apart', () => {
    expect(codex([item('i', 'failed')]).steps[0]).toMatchObject({ status: 'failed' })
    expect(codex([line(0, { type: 'task_started' }), call, line(2, { type: 'turn_aborted' })])).toMatchObject({ active: false, steps: [{ status: 'stopped' }] })
  })
  it('shows the diff of a change and starts over with a turn', () => {
    const change = line(3, { type: 'item_completed', item: { type: 'FileChange', id: 'f', status: 'completed', changes: { '/p/a.ts': { type: 'update', unified_diff: '@@ -1 +1 @@\n-old\n+new' } } } })
    expect(codex([change]).steps[0]).toMatchObject({ title: 'Edit a.ts', lines: [{ kind: 'remove', text: '-old' }, { kind: 'add', text: '+new' }] })
    expect(codex([change, line(4, { type: 'task_started' })]).steps).toEqual([])
  })
})
