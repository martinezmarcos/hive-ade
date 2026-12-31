import type { Tokens } from 'marked'
import { expect, it } from 'vitest'
import { readPage, slug, targetOf } from './markdown'

const fresh = (page: ReturnType<typeof readPage>) => page.blocks.filter((b) => b.fresh).map((b) => b.token.raw.trim())

it('marks only what an agent added or changed', () => {
  const first = readPage('# Plan\n\nOne.\n\nTwo.\n')
  expect(fresh(first)).toEqual([])
  const second = readPage('# Plan\n\nNew.\n\nOne.\n\nTwo, longer.\n', first)
  expect(fresh(second)).toEqual(['New.', 'Two, longer.'])
  // What moved is the same block, so it stays in the page as it is.
  expect(second.blocks[2]!.key).toBe(first.blocks[1]!.key)
})

it('tells apart blocks that say the same, and marks nothing when all of the file is another', () => {
  const first = readPage('Same.\n\nSame.\n')
  expect(new Set(first.blocks.map((b) => b.key)).size).toBe(2)
  expect(fresh(readPage('Other.\n', first))).toEqual([])
  expect(fresh(readPage('Same.\n\nSame.\n\nSame.\n', first))).toEqual(['Same.'])
})

it('takes the properties at the top apart, and leaves a line in the text alone', () => {
  const page = readPage('---\ntitle: Plan\n---\n# Plan\n')
  expect(page.matter).toBe('title: Plan')
  expect(page.blocks).toHaveLength(1)
  expect(readPage('One\n\n---\n\nTwo\n').matter).toBe('')
})

it('names headings as GitHub does', () => {
  const name = (text: string) => slug((readPage(text).blocks[0]!.token as Tokens.Heading).tokens)
  expect(name('## Getting `started`, now!')).toBe('getting-started-now')
  expect(name('# Qué pasó')).toBe('qué-pasó')
})

it('follows links inside of the worktree and never out of it', () => {
  expect(targetOf('docs/PLAN.md', '../README.md#top')).toEqual({ kind: 'file', path: 'README.md' })
  expect(targetOf('docs/PLAN.md', 'img/a%20b.png')).toEqual({ kind: 'file', path: 'docs/img/a b.png' })
  expect(targetOf('docs/PLAN.md', '/src/main.ts')).toEqual({ kind: 'file', path: 'src/main.ts' })
  expect(targetOf('docs/PLAN.md', '#Setup')).toEqual({ kind: 'heading', id: 'setup' })
  expect(targetOf('docs/PLAN.md', 'https://example.com/a')).toEqual({ kind: 'web', url: 'https://example.com/a' })
  for (const bad of ['../../secret', '%2e%2e/%2e%2e/secret', 'javascript:alert(1)', 'file:///etc/passwd', '//example.com/a.png', '%', ''])
    expect(targetOf('docs/PLAN.md', bad)).toBeNull()
})
