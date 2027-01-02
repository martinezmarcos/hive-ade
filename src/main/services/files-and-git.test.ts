import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/contract'
import type { Agents } from './agents'
import { decodeText, Files, fuzzyScore } from './files'
import { cleanMessage, parseNumstat, parseStatus, SourceControl } from './source-control'
import { cleanEnv } from './shell-env'

let dir: string
let root: string
let files: Files
let git: SourceControl
const emit = vi.fn()
const trash = vi.fn(async (path: string) => rmSync(path, { recursive: true }))

const openFolder = vi.fn(async (_path: string) => {})
const showInFolder = vi.fn()

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...identity } })
const identity = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const windows = process.platform === 'win32'
const put = (path: string, text: string | Buffer) => {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), text)
}
const read = (path: string) => readFileSync(join(root, path), 'utf8')

const shared = () => ({
  env: Promise.resolve({ ...cleanEnv(process.env), ...identity }), emit, trash, locate: (_id: string) => ({ path: root, isGitRepo: true }),
  settings: () => DEFAULT_SETTINGS, agents: { launch: async () => ({ name: 'Echo', file: join(dir, 'agent'), env: process.env }) } as unknown as Agents, worktreeIdAt: () => null, refresh: async () => {}
})

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-files-')))
  root = join(dir, 'shop')
  mkdirSync(root)
  sh(root, 'init', '-q', '-b', 'main')
  put('.gitignore', 'build/\n')
  put('src/app.ts', 'one\ntwo\nthree\n')
  sh(root, 'add', '.')
  sh(root, 'commit', '-qm', 'first')
  emit.mockClear()
  trash.mockClear()
  openFolder.mockClear()
  showInFolder.mockClear()
  files = new Files({ ...shared(), openFolder, showInFolder, touched: () => {} })
  git = new SourceControl(shared())
})
afterEach(() => {
  files.dispose()
  rmSync(dir, { recursive: true, force: true })
})

describe('files', () => {
  it('lists folders first and marks what Git ignores', async () => {
    put('build/out.js', '')
    expect(await files.api.list('w', '')).toMatchObject([
      { name: 'build', kind: 'directory', ignored: true },
      { name: 'src', kind: 'directory', ignored: false },
      { name: '.gitignore', kind: 'file', ignored: false }
    ])
  })

  it('never leaves the worktree', async () => {
    writeFileSync(join(dir, 'secret'), 'x')
    symlinkSync(dir, join(root, 'out'))
    symlinkSync(join(dir, 'missing'), join(root, 'dangling'))
    for (const path of ['../secret', '/etc/passwd', 'src/../../secret', 'out/secret', '.git/config']) {
      await expect(files.api.read('w', path)).rejects.toMatchObject({ code: 'invalid' })
    }
    await expect(files.api.write('w', 'dangling', 'x', null)).rejects.toMatchObject({ code: 'invalid' })
    await expect(files.api.write('w', 'out/new', 'x', null)).rejects.toMatchObject({ code: 'invalid' })
    // Deleting a link removes the link and not its target.
    await files.api.trash('w', 'out')
    expect(trash).toHaveBeenCalledWith(join(root, 'out'))
  })

  it('opens only the worktree in the file manager, and shows the rest inside its folder', async () => {
    await files.api.reveal('w', '')
    expect(openFolder.mock.calls).toEqual([[root]])
    await files.api.reveal('w', 'src/app.ts')
    await files.api.reveal('w', 'src')
    expect(showInFolder.mock.calls).toEqual([[join(root, 'src', 'app.ts')], [join(root, 'src')]])
    await expect(files.api.reveal('w', '../secret')).rejects.toMatchObject({ code: 'invalid' })
    await expect(files.api.reveal('w', 'gone.ts')).rejects.toMatchObject({ code: 'not-found' })
    expect(openFolder).toHaveBeenCalledTimes(1)
    expect(showInFolder).toHaveBeenCalledTimes(2)
  })

  it.runIf(windows)('refuses the other ways Windows has to write a path', async () => {
    for (const path of ['src\\..\\..\\secret', 'C:secret', '.GIT/config', '.git./config', '.git::$INDEX_ALLOCATION/config', 'git~1/config', 'src/app.ts:hidden', '.. /secret']) {
      await expect(files.api.read('w', path)).rejects.toMatchObject({ code: 'invalid' })
    }
  })

  it('refuses to save over a file that changed, and keeps its mode', async () => {
    chmodSync(join(root, 'src/app.ts'), 0o755)
    const opened = await files.api.read('w', 'src/app.ts')
    if (opened.kind !== 'text') throw new Error('expected text')
    const { version } = await files.api.write('w', 'src/app.ts', 'mine\n', opened.version)
    if (!windows) expect(statSync(join(root, 'src/app.ts')).mode & 0o777).toBe(0o755)
    put('src/app.ts', 'an agent wrote this\n')
    await expect(files.api.write('w', 'src/app.ts', 'mine again\n', version)).rejects.toMatchObject({ code: 'conflict' })
    expect(read('src/app.ts')).toBe('an agent wrote this\n')
    await expect(files.api.write('w', 'src/app.ts', '', null)).rejects.toMatchObject({ code: 'conflict' })
  })

  it('gives an image as its bytes, and says when it is not one', async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255])
    writeFileSync(join(root, 'a.PNG'), bytes)
    const image = await files.api.read('w', 'a.PNG')
    expect(image).toMatchObject({ kind: 'image', type: 'image/png', size: 8 })
    expect(image.kind === 'image' && Buffer.from(image.data).equals(bytes)).toBe(true)
    writeFileSync(join(root, 'a.zip'), bytes)
    expect(await files.api.read('w', 'a.zip')).toEqual({ kind: 'binary', size: 8 })
    put('large.png', 'version https://git-lfs.github.com/spec/v1\n')
    expect(await files.api.read('w', 'large.png')).toMatchObject({ kind: 'text' })
    await vi.waitFor(() => {
      writeFileSync(join(root, 'a.PNG'), Buffer.concat([bytes, bytes]))
      expect(emit).toHaveBeenCalledWith('files.changed', { worktreeId: 'w', paths: ['a.PNG'] })
    })
  })

  it('does not overwrite on rename', async () => {
    put('b.txt', 'b')
    await expect(files.api.rename('w', 'b.txt', 'src/app.ts')).rejects.toMatchObject({ code: 'conflict' })
    await expect(files.api.rename('w', 'src', 'src/inner')).rejects.toMatchObject({ code: 'invalid' })
    await files.api.rename('w', 'b.txt', 'docs/b.txt')
    expect(read('docs/b.txt')).toBe('b')
  })

  it('tells when an open folder changes', async () => {
    await files.api.list('w', 'src')
    put('src/new.ts', '')
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith('files.changed', { worktreeId: 'w', paths: ['src/new.ts'] }))
  })

  it('searches text, stops at the limit and finds names', async () => {
    put('src/long.js', `${'x'.repeat(5000)}needle${'y'.repeat(5000)}`)
    const odd = windows ? 'a b.txt' : 'a:b.txt'
    put(odd, 'a (needle)\n')
    const query = { text: 'NEEDLE', regex: false, caseSensitive: false, limit: 10 }
    const { matches } = await files.api.search('w', query)
    expect(matches.map((m) => [m.path, m.line, m.column])).toEqual([[odd, 1, 4], ['src/long.js', 1, 5001]])
    for (const m of matches) expect(m.preview.slice(m.column - 1 - m.previewStart).startsWith('needle')).toBe(true)
    expect(await files.api.search('w', { ...query, limit: 1 })).toMatchObject({ matches: [{}], truncated: true })
    expect((await files.api.search('w', { ...query, caseSensitive: true })).matches).toEqual([])
    await expect(files.api.search('w', { ...query, text: '(', regex: true })).rejects.toMatchObject({ code: 'invalid' })
    expect(await files.api.find('w', 'app', 5)).toEqual(['src/app.ts'])
  })

  it('treats bytes it could not save back as binary', () => {
    expect(decodeText(Buffer.from([0x63, 0x61, 0xe9]))).toBeNull()
    expect(decodeText(Buffer.from('café'))).toBe('café')
    expect(fuzzyScore('tabs', 'src/Tabs.tsx')!).toBeGreaterThan(fuzzyScore('tabs', 'test/a/b/s.ts')!)
  })
})

describe('source control', () => {
  it('stages, commits and shows both sides of a partly staged file', async () => {
    put('src/app.ts', 'one\nTWO\nthree\n')
    await git.api.stage('w', ['src/app.ts'])
    put('src/app.ts', 'one\nTWO\nthree\nfour\n')
    put('new file.txt', 'a\nb\n')
    expect(await git.api.status('w')).toMatchObject({
      branch: 'main', upstream: null, operation: null,
      staged: [{ path: 'src/app.ts', status: 'modified', additions: 1, deletions: 1 }],
      unstaged: [{ path: 'src/app.ts', additions: 1, deletions: 0 }, { path: 'new file.txt', status: 'untracked', additions: 2 }]
    })
    expect(await git.api.diff('w', 'src/app.ts', { type: 'staged' })).toMatchObject({ before: 'one\ntwo\nthree\n', after: 'one\nTWO\nthree\n' })
    expect(await git.api.diff('w', 'src/app.ts', { type: 'unstaged' })).toMatchObject({ before: 'one\nTWO\nthree\n' })
    const commit = await git.api.commit('w', 'second\n\n# kept', { amend: false })
    expect(commit).toMatchObject({ subject: 'second', body: '# kept', refs: ['main'] })
    expect(await git.api.commitFiles('w', commit.hash)).toMatchObject([{ path: 'src/app.ts', additions: 1, deletions: 1 }])
    expect((await git.api.diff('w', 'src/app.ts', { type: 'commit', hash: commit.hash })).before).toBe('one\ntwo\nthree\n')
    const [, first] = await git.api.log('w', { limit: 10, skip: 0 })
    expect(await git.api.commitFiles('w', first!.hash)).toHaveLength(2)
    await expect(git.api.commit('w', 'nothing', { amend: false })).rejects.toMatchObject({ code: 'invalid' })
  })

  it.skipIf(windows)('discards only what was asked, and sends new files to the trash', async () => {
    put('src/app.ts', 'changed\n')
    put('*', 'star')
    put('keep.txt', 'keep')
    await git.api.discard('w', ['*'])
    expect(read('src/app.ts')).toBe('changed\n')
    expect(existsSync(join(root, 'keep.txt'))).toBe(true)
    expect(trash.mock.calls).toEqual([[join(root, '*')]])
    await git.api.discard('w', ['src/app.ts'])
    expect(read('src/app.ts')).toBe('one\ntwo\nthree\n')
  })

  it.skipIf(windows)('describes new and renamed files without staging them', async () => {
    writeFileSync(join(dir, 'agent'), '#!/bin/sh\ncat\n')
    chmodSync(join(dir, 'agent'), 0o755)
    sh(root, 'mv', 'src/app.ts', 'src/moved.ts')
    sh(root, 'reset', '-q')
    put('new.txt', 'brand new\n')
    const prompt = await git.api.suggestMessage('w')
    expect(prompt).toContain('rename to src/moved.ts')
    expect(prompt).toContain('+brand new')
    expect((await git.api.status('w')).staged).toEqual([])
  })

  it('follows a rename', async () => {
    sh(root, 'mv', 'src/app.ts', 'src/main file.ts')
    const { staged } = await git.api.status('w')
    expect(staged).toMatchObject([{ path: 'src/main file.ts', previousPath: 'src/app.ts', status: 'renamed' }])
    expect((await git.api.diff('w', 'src/main file.ts', { type: 'staged' })).before).toBe('one\ntwo\nthree\n')
  })

  it('gathers all that changed since the base, committed or not', async () => {
    put('old name.ts', 'a\nb\nc\nd\n')
    put('gone.ts', 'x\n')
    sh(root, 'add', '.')
    sh(root, 'commit', '-qm', 'second')
    sh(root, 'switch', '-qc', 'work')
    sh(root, 'mv', 'old name.ts', 'new name.ts')
    sh(root, 'rm', '-q', 'gone.ts')
    sh(root, 'commit', '-qm', 'third')
    put('src/app.ts', 'one\n2\nthree\n')
    put('src/new.ts', 'n\n')
    sh(root, 'switch', '-q', 'main')
    sh(root, 'commit', '-q', '--allow-empty', '-m', 'elsewhere')
    sh(root, 'switch', '-q', 'work')
    const changes = await git.changesSince('w', null)
    expect(changes).toMatchObject({ base: 'main', commits: 1, files: [
      { path: 'gone.ts', status: 'deleted', deletions: 1 },
      { path: 'new name.ts', previousPath: 'old name.ts', status: 'renamed' },
      { path: 'src/app.ts', status: 'modified', additions: 1, deletions: 1 },
      { path: 'src/new.ts', status: 'untracked', additions: 1 }
    ] })
    const since = { type: 'since', hash: changes.from } as const
    expect(await git.api.diff('w', 'new name.ts', since)).toMatchObject({ before: 'a\nb\nc\nd\n', after: 'a\nb\nc\nd\n' })
    expect(await git.api.diff('w', 'src/app.ts', since)).toMatchObject({ before: 'one\ntwo\nthree\n', after: 'one\n2\nthree\n' })
    expect(await git.api.diff('w', 'gone.ts', since)).toMatchObject({ before: 'x\n', after: '' })
    // A base that was deleted is not an error.
    expect((await git.changesSince('w', 'deleted')).base).toBe('main')
    sh(root, 'switch', '-q', 'main', '--discard-changes')
    expect((await git.changesSince('w', null)).base).toBeNull()
  })

  it('knows which files each worktree changed itself', async () => {
    const at = (id: string) => (id === 'main' ? root : join(dir, id))
    const trees = new SourceControl({ ...shared(), locate: (id) => ({ path: at(id), isGitRepo: true }) })
    const write = (id: string, path: string, text: string) => writeFileSync(join(at(id), path), text)
    const commit = (id: string) => { sh(at(id), 'add', '.'); sh(at(id), 'commit', '-qm', 'work') }
    const touched = async (...ids: string[]) => Object.fromEntries([...(await trees.touched(ids, 'main'))].map(([id, paths]) => [id, [...paths].sort()]))
    // Never pushed: both start from it, and neither made it.
    put('unpushed.ts', '1\n')
    put('cart.ts', 'a\nb\nc\nd\n')
    commit('main')
    for (const id of ['one', 'two']) sh(root, 'worktree', 'add', '-q', '-b', id, at(id))
    expect(await touched('one', 'two')).toEqual({ one: [], two: [] })
    write('one', 'src/app.ts', 'one\n')
    commit('one')
    write('one', 'ñ new.ts', 'x\n')
    sh(at('two'), 'mv', 'cart.ts', 'basket.ts')
    write('two', 'src/app.ts', 'two\n')
    expect(await touched('one', 'two', 'gone')).toEqual({ one: ['src/app.ts', 'ñ new.ts'], two: ['basket.ts', 'cart.ts', 'src/app.ts'] })
    commit('two')
    expect((await touched('one', 'two')).two).toEqual(['basket.ts', 'cart.ts', 'src/app.ts'])
    // Main moved on and was merged in: that is not work of this one.
    put('later.ts', '1\n')
    commit('main')
    sh(at('one'), 'merge', '-q', '--no-edit', 'main')
    expect((await touched('one', 'two')).one).toEqual(['src/app.ts', 'ñ new.ts'])
    // Made on top of another card: what is in both is not in the way of either.
    sh(root, 'worktree', 'add', '-q', '-b', 'three', at('three'), 'two')
    write('three', 'only.ts', '1\n')
    commit('three')
    expect(await touched('two', 'three')).toEqual({ two: [], three: ['only.ts'] })
  })

  it('shows what changed since a moment, also after a commit, and leaves the index alone', async () => {
    put('src/app.ts', 'one\n2\nthree\n')
    put('src/new.ts', 'n\n')
    put('src/still.ts', 's\n')
    const tree = await git.snapshot('w')
    expect((await git.api.status('w')).staged).toEqual([])
    expect((await git.changesSinceTree('w', tree, null)).files).toEqual([])
    put('src/new.ts', 'n\nmore\n')
    sh(root, 'add', 'src/app.ts')
    sh(root, 'commit', '-qm', 'second')
    expect((await git.changesSinceTree('w', tree, null)).files).toMatchObject([{ path: 'src/new.ts', status: 'modified' }])
    expect(await git.api.diff('w', 'src/new.ts', { type: 'since', hash: tree })).toMatchObject({ before: 'n\n', after: 'n\nmore\n' })
    await expect(git.changesSinceTree('w', 'a'.repeat(40), null)).rejects.toMatchObject({ code: 'not-found' })
  })

  it('sees a change of the same size made in the second the file was staged', async () => {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    await wait(1000 - (Date.now() % 1000))
    put('src/app.ts', 'aaa\n')
    sh(root, 'add', 'src/app.ts')
    put('src/app.ts', 'bbb\n')
    await wait(1100)
    const tree = await git.snapshot('w')
    expect(sh(root, 'show', `${tree}:src/app.ts`)).toContain('bbb')
  })

  it('switches branches without losing work', async () => {
    await git.api.createBranch('w', 'feature', null)
    await git.api.checkout('w', 'feature')
    put('src/app.ts', 'feature\n')
    await git.api.stage('w', ['src/app.ts'])
    await git.api.commit('w', 'on feature', { amend: false })
    put('src/app.ts', 'unsaved\n')
    await expect(git.api.checkout('w', 'main')).rejects.toMatchObject({ code: 'dirty' })
    expect(read('src/app.ts')).toBe('unsaved\n')
    await git.api.discard('w', ['src/app.ts'])
    await git.api.checkout('w', 'main')
    await expect(git.api.deleteBranch('w', 'feature', { force: false })).rejects.toMatchObject({ code: 'dirty' })
    await git.api.deleteBranch('w', 'feature', { force: true })
    expect((await git.api.branches('w')).map((b) => [b.name, b.isCurrent])).toEqual([['main', true]])
    await expect(git.api.createBranch('w', '--force', null)).rejects.toMatchObject({ code: 'invalid' })
    await expect(git.api.createBranch('w', 'a b', null)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('publishes, pulls and refuses to overwrite the remote', async () => {
    await expect(git.api.push('w')).rejects.toMatchObject({ code: 'invalid' })
    sh(dir, 'init', '-q', '--bare', '-b', 'main', 'remote.git')
    sh(root, 'remote', 'add', 'origin', join(dir, 'remote.git'))
    await git.api.push('w')
    expect(await git.api.status('w')).toMatchObject({ upstream: 'origin/main', ahead: 0, behind: 0 })
    sh(dir, 'clone', '-q', 'remote.git', 'other')
    writeFileSync(join(dir, 'other/x'), 'x')
    sh(join(dir, 'other'), 'add', '.')
    sh(join(dir, 'other'), 'commit', '-qm', 'theirs')
    sh(join(dir, 'other'), 'push', '-q')
    await git.api.fetch('w')
    expect(await git.api.status('w')).toMatchObject({ behind: 1 })
    sh(root, 'commit', '-q', '--allow-empty', '-m', 'mine')
    await expect(git.api.push('w')).rejects.toMatchObject({ code: 'conflict' })
    await expect(git.api.pull('w')).rejects.toMatchObject({ code: 'conflict' })
    sh(root, 'reset', '-q', '--hard', 'HEAD~1')
    await git.api.pull('w')
    expect(read('x')).toBe('x')
  })

  it('shows a conflict and the merge in progress', async () => {
    sh(root, 'switch', '-qc', 'side')
    put('src/app.ts', 'side\n')
    sh(root, 'commit', '-qam', 'side')
    sh(root, 'switch', '-q', 'main')
    put('src/app.ts', 'main\n')
    sh(root, 'commit', '-qam', 'main')
    expect(() => sh(root, 'merge', '-q', 'side')).toThrow()
    expect(await git.api.status('w')).toMatchObject({ operation: 'merge', staged: [], unstaged: [{ path: 'src/app.ts', status: 'conflicted' }] })
    expect((await git.api.diff('w', 'src/app.ts', { type: 'unstaged' })).before).toBe('main\n')
    await expect(git.api.discard('w', ['src/app.ts'])).rejects.toMatchObject({ code: 'conflict' })
  })

  it('works before the first commit', async () => {
    rmSync(join(root, '.git'), { recursive: true })
    sh(root, 'init', '-q', '-b', 'main')
    expect(await git.api.log('w', { limit: 5, skip: 0 })).toEqual([])
    await git.api.stage('w', ['src/app.ts'])
    expect((await git.api.status('w')).staged).toMatchObject([{ path: 'src/app.ts', status: 'added', additions: 3 }])
    await git.api.unstage('w', ['src/app.ts'])
    expect((await git.api.status('w')).staged).toEqual([])
    const { from, commits, files } = await git.changesSince('w', null)
    expect(commits).toBe(0)
    expect(files.map((f) => f.path)).toEqual(['.gitignore', 'src/app.ts'])
    expect(await git.api.diff('w', 'src/app.ts', { type: 'since', hash: from })).toMatchObject({ before: '', after: 'one\ntwo\nthree\n' })
  })

  it('reads odd names and tidies an agent answer', () => {
    expect(parseNumstat('1\t2\t\0old\0new\0-\t-\timg.png\0')).toEqual(new Map([['new', { additions: 1, deletions: 2 }], ['img.png', { additions: 0, deletions: 0 }]]))
    expect(parseStatus('# branch.head (detached)\0? a b\0')).toMatchObject({ branch: null, unstaged: [{ path: 'a b' }] })
    expect(cleanMessage('```\nAdd x\n```')).toBe('Add x')
  })
})
