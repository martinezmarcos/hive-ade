import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { openIn, parseFonts } from './desktop'

it('lists each font once, by its first name, and knows the fixed-width ones', () => {
  expect(parseFonts('Noto Sans,Noto Sans Bold\nCascadia:spacing=100\nJetBrainsMono NF\nNoto Sans\n.hidden\n\nA\\, B\n')).toEqual([
    { name: 'A, B', monospace: false }, { name: 'Cascadia', monospace: true },
    { name: 'JetBrainsMono NF', monospace: true }, { name: 'Noto Sans', monospace: false }
  ])
})
it.runIf(process.platform !== 'win32')('passes a folder to another app without running what its name says', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-open-'))
  const env = { PATH: process.env['PATH'] ?? '' }
  const path = join(dir, 'a "$(touch pwned)" b')
  mkdirSync(path)
  await openIn(`printf '%s' --flag >${join(dir, 'x')}; printf '%s' >${join(dir, 'out')}`, path, env)
  await vi.waitFor(() => expect(readFileSync(join(dir, 'out'), 'utf8')).toBe(path))
  expect(existsSync(join(path, 'pwned'))).toBe(false)
  await expect(openIn('no-such-editor', path, env)).rejects.toMatchObject({ code: 'invalid', message: '"no-such-editor" was not found.' })
  rmSync(dir, { recursive: true })
})
