type Item = { id: string; folder?: string | null | undefined }
/** What the list shows at its first level: a folder with its projects, or a project alone. */
export type Block<T> = { folder: string | null; projects: T[] }

/** A folder is only the name its projects share. It is where the first of them is, and goes away with the last one. */
export function blocks<T extends Item>(projects: T[]): Block<T>[] {
  const found: Block<T>[] = []
  for (const project of projects) {
    const folder = project.folder ?? null
    const block = folder !== null && found.find((b) => b.folder === folder)
    if (block) block.projects.push(project)
    else found.push({ folder, projects: [project] })
  }
  return found
}

/** Keeps each folder together. The order of the projects is also the one of the shortcuts, so it has to be the one on screen. */
export const grouped = <T extends Item>(projects: T[]): T[] => blocks(projects).flatMap((b) => b.projects)

/** Puts a project last in a folder, or right after the folder it leaves. */
export function inFolder<T extends Item>(projects: T[], id: string, folder: string | null): T[] {
  const project = projects.find((p) => p.id === id)
  if (!project || (project.folder ?? null) === folder) return projects
  const rest = projects.filter((p) => p !== project)
  const last = rest.findLastIndex((p) => (p.folder ?? null) === (folder ?? project.folder))
  rest.splice(last < 0 ? projects.indexOf(project) : last + 1, 0, { ...project, folder })
  return grouped(rest)
}

/** The ids after moving a block one place, or one project inside its folder. Null when there is no place to go. */
export function moved<T extends Item>(projects: T[], what: { folder: string } | { id: string }, step: -1 | 1): string[] | null {
  const all = blocks(projects)
  const index = all.findIndex((b) => ('folder' in what ? b.folder === what.folder : b.projects.some((p) => p.id === what.id)))
  const block = all[index]
  if (!block) return null
  const swap = <U>(items: U[], from: number) => {
    const to = from + step
    return items[to] === undefined ? null : items.with(from, items[to]).with(to, items[from]!)
  }
  if ('folder' in what || block.folder === null) return swap(all, index)?.flatMap((b) => b.projects.map((p) => p.id)) ?? null
  const inside = swap(block.projects, block.projects.findIndex((p) => p.id === what.id))
  return inside && all.with(index, { ...block, projects: inside }).flatMap((b) => b.projects.map((p) => p.id))
}
