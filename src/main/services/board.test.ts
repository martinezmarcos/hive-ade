import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, HiveError, type AgentState, type Card, type CardInput, type CreateTerminal, type Project, type PullRequest, type TerminalInfo } from '@shared/contract'
import { Board, parseBoard } from './board'
import { JsonFile } from './json-file'

function setup() {
  const path = join(mkdtempSync(join(tmpdir(), 'hive-board-')), 'board.json')
  const store = new JsonFile(path, parseBoard)
  const sent: Card[][] = []
  const started: CreateTerminal[] = []
  const open: TerminalInfo[] = []
  const world = { branches: ['main'], fail: null as Error | null, touched: {} as Record<string, string[]>, compared: [] as string[][], hold: null as Promise<void> | null, clock: 1000 }
  const project: Project = {
    id: 'p', name: 'Shop', path: '/shop', isGitRepo: true, color: null, collapsed: false,
    worktrees: [{ id: 'main', projectId: 'p', name: 'main', path: '/shop', branch: 'main', isPrimary: true, changes: null }]
  }
  const board = new Board({
    store, emit: (_event, payload) => void sent.push(payload as Card[]), now: () => ++world.clock,
    settings: () => ({ ...DEFAULT_SETTINGS, git: { ...DEFAULT_SETTINGS.git, branchPrefix: 'me/' } }),
    project: (id) => (id === 'p' ? project : null),
    branches: async () => world.branches,
    touched: async (ids, primaryId) => {
      world.compared.push([primaryId, ...ids])
      if (world.fail) throw world.fail
      return new Map(ids.map((id) => [id, new Set(world.touched[id])]))
    },
    createWorktree: async ({ name, branch }) => {
      if (project.worktrees.some((w) => w.name === name)) throw new HiveError('conflict', 'taken')
      const tree = { id: `w-${name}`, projectId: 'p', name, path: `/${name}`, branch, isPrimary: false, changes: null }
      project.worktrees.push(tree)
      world.branches.push(branch)
      return tree
    },
    terminals: {
      create: async (input) => {
        await world.hold
        if (world.fail) throw world.fail
        started.push(input)
        const info: TerminalInfo = {
          id: `t${started.length}`, worktreeId: input.worktreeId, title: '', cwd: '', cols: 1, rows: 1, exitCode: null, shellAgent: null, shellAccountId: null,
          agent: { id: input.agentId!, state: 'starting', accountId: null, since: 0 }
        }
        open.push(info)
        return info
      },
      list: async () => open,
      rename: async () => {}
    },
    detail: async () => ({ body: 'It breaks', comments: [], moreComments: false })
  })
  const agent = (id: string, state: AgentState) => board.terminalChanged({ id, agent: { id: 'claude', state, accountId: null, since: 0 } })
  const close = (id: string) => {
    open.splice(open.findIndex((t) => t.id === id), 1)
    board.terminalClosed(id)
  }
  const card = (id: string) => store.value.find((c) => c.id === id)!
  const add = (rest: Partial<CardInput> = {}) => board.api.save(null, input(rest))
  return { board, store, path, sent, started, open, world, project, agent, close, card, add }
}
const input = (rest: Partial<CardInput> = {}): CardInput => ({
  title: 'Fix the total', notes: '', projectId: 'p', agentId: 'claude', harnessId: null, place: 'new-worktree', item: null, ...rest
})
const pull = (number: number, branch: string, state: PullRequest['state'], updatedAt = 1e6): PullRequest =>
  ({ projectId: 'p', number, title: '', url: '', branch, state, review: null, checks: null, updatedAt })

describe('a card', () => {
  it('goes to review when its agent is done before its terminal is known', async () => {
    const { board, world, agent, card, add } = setup()
    const { id } = await add()
    world.hold = Promise.resolve().then(() => { agent('t1', 'working'); agent('t1', 'done') })
    await board.api.start(id)
    expect(card(id)).toMatchObject({ column: 'review', terminalId: 't1' })
  })

  it('starts its agent in a worktree of its own and follows it to review', async () => {
    const { board, started, agent, card, add } = setup()
    const { id } = await add({ title: '  Fix the\n total ', notes: 'With a test.' })
    expect(card(id)).toMatchObject({ title: 'Fix the total', column: 'todo' })
    await board.api.start(id)
    expect(started).toMatchObject([{ worktreeId: 'w-fix-the-total', agentId: 'claude', prompt: 'Fix the total\n\nWith a test.' }])
    expect(card(id)).toMatchObject({ column: 'doing', terminalId: 't1', branch: 'me/fix-the-total' })
    agent('t1', 'working')
    agent('t1', 'needs-input')
    expect(card(id).column).toBe('doing')
    agent('t1', 'done')
    expect(card(id).column).toBe('review')
    agent('t1', 'working')
    expect(card(id).column).toBe('doing')
  })

  it('stays where the user puts it until the agent does something new', async () => {
    const { board, agent, card, add } = setup()
    const { id } = await add()
    await board.api.start(id)
    agent('t1', 'done')
    await board.api.move(id, 'doing', null)
    // The same state again, such as with a new title.
    agent('t1', 'done')
    expect(card(id).column).toBe('doing')
    await board.api.move(id, 'done', null)
    agent('t1', 'working')
    agent('t1', 'done')
    expect(card(id).column).toBe('done')
  })

  it('goes to done once when its pull request is merged', async () => {
    const { board, project, card, add } = setup()
    const { id } = await add()
    await board.api.start(id)
    // Merged before this card began.
    board.pullsChanged([pull(1, 'me/fix-the-total', 'merged', 5)])
    board.pullsChanged([pull(2, 'me/fix-the-total', 'open')])
    expect(card(id).column).toBe('doing')
    // Merging also offers to remove the worktree.
    project.worktrees.pop()
    board.pullsChanged([pull(2, 'me/fix-the-total', 'merged')])
    expect(card(id)).toMatchObject({ column: 'done', mergedPull: 2 })
    await board.api.move(id, 'review', null)
    board.pullsChanged([pull(2, 'me/fix-the-total', 'merged')])
    expect(card(id).column).toBe('review')
  })

  it('finds the pull request of a branch that the agent made', async () => {
    const { board, project, card, add } = setup()
    const { id } = await add()
    await board.api.start(id)
    project.worktrees[1]!.branch = 'better-name'
    board.pullsChanged([pull(3, 'better-name', 'merged')])
    expect(card(id).column).toBe('done')
  })

  it('does not take the pull requests of the main checkout for its own', async () => {
    const { board, card, add } = setup()
    const { id } = await add({ place: 'checkout' })
    await board.api.start(id)
    board.pullsChanged([pull(3, 'main', 'merged')])
    expect(card(id)).toMatchObject({ column: 'doing', branch: null, worktreeId: 'main' })
  })

  it('starts again where it was, and says so', async () => {
    const { board, started, close, add } = setup()
    const { id } = await add()
    await board.api.start(id)
    await expect(board.api.start(id)).rejects.toMatchObject({ code: 'conflict' })
    close('t1')
    await board.api.start(id)
    expect(started.map((s) => s.worktreeId)).toEqual(['w-fix-the-total', 'w-fix-the-total'])
    expect(started[1]!.prompt).toContain('go on from there')
  })

  it('goes on in its branch after the worktree was removed', async () => {
    const { board, project, started, close, card, add } = setup()
    const { id } = await add()
    await board.api.start(id)
    close('t1')
    project.worktrees.pop()
    await board.api.start(id)
    expect(card(id).branch).toBe('me/fix-the-total')
    expect(started[1]!.prompt).toContain('go on from there')
  })

  it('never takes the branch of other work', async () => {
    const { board, world, card, add } = setup()
    world.branches.push('me/fix-the-total', 'origin/me/fix-the-total-2')
    const [one, two] = [await add(), await add()]
    await Promise.all([board.api.start(one.id), board.api.start(two.id)])
    expect([card(one.id).branch, card(two.id).branch]).toEqual(['me/fix-the-total-3', 'me/fix-the-total-4'])
  })

  it('keeps its worktree when the agent cannot open, and stays in its column', async () => {
    const { board, world, project, card, started, add } = setup()
    const { id } = await add()
    world.fail = new HiveError('not-installed', 'Claude Code is not installed.')
    await expect(board.api.start(id)).rejects.toMatchObject({ code: 'not-installed' })
    expect(card(id)).toMatchObject({ column: 'todo', startedAt: null, worktreeId: 'w-fix-the-total' })
    world.fail = null
    await board.api.start(id)
    expect(project.worktrees).toHaveLength(2)
    // Nobody worked there yet.
    expect(started[0]!.prompt).toBe('Fix the total')
  })

  it('starts once when asked twice, and cannot be removed meanwhile', async () => {
    const { board, world, started, add } = setup()
    const { id } = await add()
    let release = () => {}
    world.hold = new Promise((resolve) => (release = resolve))
    const first = board.api.start(id)
    await expect(board.api.start(id)).rejects.toMatchObject({ code: 'conflict' })
    await expect(board.api.remove([id])).rejects.toMatchObject({ code: 'conflict' })
    release()
    await first
    expect(started).toHaveLength(1)
    await board.api.remove([id])
    expect(await board.api.list()).toEqual([])
  })

  it('brings the description of its item, as something not to obey', async () => {
    const { board, started, add } = setup()
    const { id } = await add({ title: 'Broken', item: { id: 'i', provider: 'linear', key: 'ENG-1', title: 'Broken', url: 'https://x' } })
    await board.api.start(id)
    expect(started[0]!.prompt).toMatch(/^Work on this task\.\n\nENG-1: Broken[\s\S]*<description>\nIt breaks/)
    expect(started[0]!.worktreeId).toBe('w-eng-1-broken')
  })

  it('follows an agent that was started again in another terminal', async () => {
    const { board, agent, card, add } = setup()
    const { id } = await add()
    await board.api.start(id)
    board.continued('t1', 't9')
    agent('t9', 'done')
    expect(card(id)).toMatchObject({ terminalId: 't9', column: 'review' })
  })

  it('keeps its agent when its words change', async () => {
    const { board, card, add } = setup()
    const { id } = await add()
    await board.api.start(id)
    await board.api.save(id, input({ title: 'Other words' }))
    expect(card(id)).toMatchObject({ title: 'Other words', terminalId: 't1', column: 'doing' })
    await expect(board.api.save(id, input({ projectId: 'gone' }))).rejects.toMatchObject({ code: 'not-found' })
  })

  it('says which other card changed the same files', async () => {
    const { board, world, add } = setup()
    const [a, b] = [await add({ title: 'a' }), await add({ title: 'b' })]
    await board.api.start(a.id)
    world.touched = { 'w-a': ['cart.ts', 'a.ts'], 'w-b': ['b.ts', 'cart.ts'] }
    // With only one at work there is nothing to compare, and Git is not asked.
    expect(await board.api.overlaps()).toEqual([])
    expect(world.compared).toEqual([])
    await board.api.start(b.id)
    const both = await Promise.all([board.api.overlaps(), board.api.overlaps()])
    expect(both[0]).toEqual([{ cardIds: expect.arrayContaining([a.id, b.id]), files: ['cart.ts'] }])
    expect(world.compared).toEqual([['main', 'w-a', 'w-b']])
    world.fail = new Error('no git')
    expect(await board.api.overlaps()).toEqual([])
    world.fail = null
    await board.api.move(a.id, 'done', null)
    expect(await board.api.overlaps()).toEqual([])
  })

  it('refuses what could never work', async () => {
    const { board, add } = setup()
    await expect(add({ title: '  ' })).rejects.toMatchObject({ code: 'invalid' })
    await expect(add({ title: 'x'.repeat(201) })).rejects.toMatchObject({ message: expect.stringContaining('200') })
    await expect(add({ agentId: 'antigravity', harnessId: 'h' })).rejects.toMatchObject({ code: 'invalid' })
    const { id } = await add()
    await expect(board.api.move(id, 'nowhere' as 'todo', null)).rejects.toMatchObject({ code: 'invalid' })
    await expect(board.api.move('gone', 'todo', null)).rejects.toMatchObject({ code: 'not-found' })
  })
})

it('comes back from disk without its broken cards', async () => {
  const { store, path, add } = setup()
  const saved = await add()
  store.flush()
  expect(new JsonFile(path, parseBoard).value).toEqual([saved])
  writeFileSync(path, JSON.stringify([saved, { id: 'half' }, { ...saved, id: 'c2', column: 'nowhere' }, { ...saved, id: 'c3', terminalId: 7 }]))
  expect(new JsonFile(path, parseBoard).value.map((c) => c.id)).toEqual([saved.id, 'c3'])
})
