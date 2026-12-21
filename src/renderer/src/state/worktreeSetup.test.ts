import { expect, it } from 'vitest'
import { parseSetup, setupSummary } from './worktreeSetup'

it('trims the command and parses one copy pattern per nonempty line', () => {
  expect(parseSetup('  npm ci\n  npm run build  ', ' .env* \r\n\n config/local file.json\n  **/.env  ')).toEqual({
    command: 'npm ci\n  npm run build',
    copy: ['.env*', 'config/local file.json', '**/.env']
  })
  expect(parseSetup(' \n ', '\r\n  ')).toEqual({ command: '', copy: [] })
})

it('summarizes empty, command-only, copy-only and combined setup', () => {
  expect(setupSummary()).toBe('No worktree setup configured.')
  expect(setupSummary({ command: '', copy: [] })).toBe('No worktree setup configured.')
  expect(setupSummary({ command: 'npm ci', copy: [] })).toBe('Run npm ci.')
  expect(setupSummary({ command: '', copy: ['.env*'] })).toBe('Copy .env*.')
  expect(setupSummary({ command: 'npm ci\nnpm run build', copy: ['.env*', 'local.json'] })).toBe(
    'Run npm ci · npm run build and copy .env*, local.json.'
  )
})
