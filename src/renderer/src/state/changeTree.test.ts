import { expect, it } from 'vitest'
import type { GitChange } from '@shared/contract'
import { changeTree, folderPaths } from './changeTree'
const file = (path: string, extra: Partial<GitChange> = {}): GitChange => ({
  path,
  previousPath: null,
  status: 'modified',
  additions: 1,
  deletions: 0,
  ...extra
})
it('groups nested changes by exact directory and includes descendants in folder actions', () => {
  const root = file('top'),
    renamed = file('a/b/new', { previousPath: 'old', status: 'renamed' }),
    conflict = file('a/conflict', { status: 'conflicted' })
  const tree = changeTree([root, renamed, conflict, file('ab/test')])
  expect(tree.files).toEqual([root])
  const a = tree.folders.get('a')!
  expect(a.folders.get('b')!.files).toEqual([renamed])
  expect(a.files).toEqual([conflict])
  expect(folderPaths(a.descendants, true)).toEqual(['old', 'a/b/new', 'a/conflict'])
  expect(folderPaths(a.descendants, false)).toEqual(['a/b/new'])
})
