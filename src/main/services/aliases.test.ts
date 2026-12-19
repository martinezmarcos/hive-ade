import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/contract'
import { Agents } from './agents'
import { expandAlias, parseAliases } from './aliases'

describe('the aliases of a shell', () => {
  it('are read as bash, zsh and fish print them', () => {
    const text = "alias cx='claude --yolo'\nalias -- -='cd -'\nll='ls -l'\nla=ls\nalias gs 'git status'\nalias q='echo '\\''hi'\\'''\n"
    expect([...parseAliases(text)]).toEqual([['cx', 'claude --yolo'], ['-', 'cd -'], ['ll', 'ls -l'], ['la', 'ls'], ['gs', 'git status'], ['q', "echo 'hi'"]])
  })
  it('can set variables, name each other and name themselves', () => {
    const aliases = new Map([['work', 'MODE="a b" DIR=~/w cx --two'], ['cx', 'claude --one'], ['claude', 'claude --zero']])
    expect(expandAlias('work', aliases)).toEqual({ command: 'claude', args: ['--zero', '--one', '--two'], env: { MODE: 'a b', DIR: `${homedir()}/w` } })
    expect(expandAlias('other', aliases)).toBeNull()
  })
  it('are refused when only a shell could run them', () => {
    for (const value of ['cd x && claude', 'claude $(cat f)', 'claude "$X"', 'claude | tee log']) expect(() => expandAlias('a', new Map([['a', value]]))).toThrow(/alias a/)
    expect(expandAlias('a', new Map([['a', "claude 'a && $b'"]]))?.args).toEqual(['a && $b'])
    expect(expandAlias('a', new Map([['a', '"$HOME/bin/claude"']]))?.command).toBe(`${homedir()}/bin/claude`)
  })
})

describe.skipIf(!existsSync('/bin/bash'))('an agent whose command is an alias', () => {
  let dir: string
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'hive-alias-')))
    writeFileSync(join(dir, 'claude'), '#!/bin/sh\n')
    chmodSync(join(dir, 'claude'), 0o755)
    vi.stubEnv('SHELL', '/bin/bash')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  })
  const agents = (calledAs: string[]) => {
    const all = { ...DEFAULT_SETTINGS, agents: { ...DEFAULT_SETTINGS.agents, claude: { ...DEFAULT_SETTINGS.agents.claude, calledAs } } }
    return new Agents({ env: Promise.resolve({ PATH: `${dir}:/usr/bin:/bin`, HOME: dir }), settings: () => all, emit: () => {}, account: () => ({ id: 'system-claude', env: {} }) })
  }

  it.skipIf(process.platform === 'win32')('starts what the alias stands for, with the login chosen in Hive', async () => {
    writeFileSync(join(dir, '.bash_profile'), "echo noise\nalias cx='CLAUDE_CONFIG_DIR=~/other MODE=x claude --yolo'\n")
    const launch = await agents(['cx', '--model', 'm']).launch('claude', { called: true, name: 'helper', prompt: 'look' })
    expect(launch).toMatchObject({ file: join(dir, 'claude'), args: ['--yolo', '--model', 'm', '--name', 'helper', 'look'], env: { MODE: 'x' } })
    expect(launch.env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    await expect(agents(['cy']).launch('claude', { called: true })).rejects.toMatchObject({ code: 'not-installed' })
  })
})
