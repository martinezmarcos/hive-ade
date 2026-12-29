import { expect, it } from 'vitest'
import { canBeBot } from '@shared/contract'
import { parseOpenCodeModels } from './opencode-models'

it('finds the models of every provider, and nothing that is not one', () => {
  const output = 'Update available: 2.7.0\n\nopencode/big-pickle\r\nopenrouter/qwen/qwen3-coder:free\n@custom/a.b\nopencode/big-pickle\nsee https://opencode.ai/docs\n'
  expect(parseOpenCodeModels(output).map((m) => m.id)).toEqual(['opencode/big-pickle', 'openrouter/qwen/qwen3-coder:free', '@custom/a.b'])
  expect(parseOpenCodeModels('')).toEqual([])
})

it('takes OpenCode for a bot only from version 2', () => {
  const opencode = (version: string | null, binaryPath: string | null = '/usr/bin/opencode') => canBeBot({ id: 'opencode', binaryPath, version })
  expect([opencode('2.6.7'), opencode('10.0.0'), opencode('1.9.0'), opencode(null), opencode('2.6.7', null)]).toEqual([true, true, false, false, false])
  expect(canBeBot({ id: 'codex', binaryPath: '/usr/bin/codex', version: null })).toBe(true)
  expect(canBeBot({ id: 'antigravity', binaryPath: '/usr/bin/agy', version: '3.0.0' })).toBe(false)
})
