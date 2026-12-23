import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { claudeModels, parseModels } from './claude-models'

const greeting = (models: unknown) => JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'models', response: { models } } })

it('finds the models among the other lines, without the usual one', () => {
  const output = ['not json', '{"type":"system"}', greeting([{ value: 'default', displayName: 'Default' }, { value: 'opus', displayName: 'Opus 5.6', resolvedModel: 'x' }])].join('\n')
  expect(parseModels(output)).toEqual([{ id: 'opus', name: 'Opus 5.6' }])
  expect(parseModels('{"type":"system"}\n')).toBeNull()
})

it.skipIf(process.platform === 'win32')('asks without hooks, and says so when there is no answer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-models-'))
  const env = { PATH: process.env['PATH'] ?? '' }
  try {
    const file = join(dir, 'claude')
    const program = (body: string) => (writeFileSync(file, `#!${process.execPath}\n${body}`), chmodSync(file, 0o755))
    program(`require('fs').writeFileSync(__filename + '.args', JSON.stringify(process.argv.slice(2)))
process.stdin.once('data', (d) => { if (JSON.parse(d).request.subtype === 'initialize') console.log(${JSON.stringify(greeting([{ value: 'haiku', displayName: 'Haiku 5.5' }]))}) })`)
    await expect(claudeModels(file, env)).resolves.toEqual([{ id: 'haiku', name: 'Haiku 5.5' }])
    expect(readFileSync(`${file}.args`, 'utf8')).toContain('disableAllHooks')
    program('process.exit(1)')
    await expect(claudeModels(file, env)).rejects.toMatchObject({ code: 'internal' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
