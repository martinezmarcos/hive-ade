import { expect, it } from 'vitest'
import { blocks, grouped, inFolder, moved } from './folders'

const list = (...items: string[]) => items.map((item) => {
  const [id, folder] = item.split(':')
  return { id: id!, folder: folder ?? null }
})
const ids = (items: { id: string }[]) => items.map((p) => p.id).join('')

it('keeps a folder together, where its first project is', () => {
  const projects = list('a', 'b:work', 'c', 'd:work')
  expect(blocks(projects).map((b) => [b.folder, ids(b.projects)])).toEqual([[null, 'a'], ['work', 'bd'], [null, 'c']])
  expect(ids(grouped(projects))).toBe('abdc')
})

it('takes a project into a folder without moving the folder', () => {
  expect(ids(inFolder(list('a', 'b', 'c:work', 'd:work', 'e'), 'a', 'work'))).toBe('bcdae')
  // A new folder starts where the project was.
  expect(ids(inFolder(list('a', 'b', 'c'), 'b', 'new'))).toBe('abc')
})

it('leaves a project right after the folder it was in', () => {
  const left = inFolder(list('a:work', 'b:work', 'c'), 'a', null)
  expect(ids(left)).toBe('bac')
  expect(left.find((p) => p.id === 'a')!.folder).toBeNull()
  expect(ids(inFolder(list('x', 'a:work', 'c'), 'a', null))).toBe('xac')
})

it('moves past a whole folder, or inside its own', () => {
  const projects = list('a', 'b:work', 'c:work', 'd')
  expect(moved(projects, { id: 'a' }, 1)?.join('')).toBe('bcad')
  expect(moved(projects, { folder: 'work' }, 1)?.join('')).toBe('adbc')
  expect(moved(projects, { id: 'b' }, 1)?.join('')).toBe('acbd')
  expect(moved(projects, { id: 'b' }, -1)).toBeNull()
  expect(moved(projects, { id: 'd' }, 1)).toBeNull()
})
