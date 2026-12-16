import type { GitChange } from '@shared/contract'

export type ChangeFolder = { folders: Map<string, ChangeFolder>; files: GitChange[]; descendants: GitChange[] }
const folder = (): ChangeFolder => ({ folders: new Map(), files: [], descendants: [] })
export function changeTree(changes: GitChange[]) {
  const root = folder()
  for (const change of changes) {
    let parent = root
    for (const name of change.path.split('/').slice(0, -1)) {
      if (!parent.folders.has(name)) parent.folders.set(name, folder())
      parent = parent.folders.get(name)!
      parent.descendants.push(change)
    }
    parent.files.push(change)
  }
  return root
}
export function folderPaths(changes: GitChange[], staged: boolean) {
  return [
    ...new Set(
      changes.flatMap((c) =>
        staged ? (c.previousPath ? [c.previousPath, c.path] : [c.path]) : c.status === 'conflicted' ? [] : [c.path]
      )
    )
  ]
}
