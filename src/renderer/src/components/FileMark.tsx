import { Icon } from './Icons'

/** Hue per family of files, enough to tell them apart at a glance. */
const FAMILIES: [RegExp, number][] = [
  [/\.(tsx?|mts|cts)$/, 212],
  [/\.(jsx?|mjs|cjs|json[c5]?)$/, 46],
  [/\.(css|scss|less|html?|svg|vue|svelte)$/, 300],
  [/\.(mdx?|txt|rst)$/, 190],
  [/\.(py|rb|php|lua)$/, 160],
  [/\.(rs|go|c|cc|cpp|h|hpp|java|kt|swift|zig)$/, 20],
  [/\.(ya?ml|toml|ini|env|lock|conf)$|^\./, 260],
  [/\.(sh|bash|zsh|fish|sql)$/, 120]
]
export function FileMark({ path, size = 14 }: { path: string; size?: number }) {
  const name = path.split('/').at(-1)!
  const hue = FAMILIES.find(([pattern]) => pattern.test(name))?.[1]
  return (
    <span className="file-mark" style={hue === undefined ? undefined : { color: `hsl(${hue} 48% var(--mark-l))` }}>
      <Icon name="file" size={size} />
    </span>
  )
}
export const baseName = (path: string) => path.split('/').at(-1)!
/** Paths inside a worktree use `/` everywhere. A whole one is written the way its system does. */
export const fullPath = (root: string, path: string) => (root.includes('\\') ? root + '\\' + path.replaceAll('/', '\\') : root + '/' + path)
export const dirName = (path: string) => path.split('/').slice(0, -1).join('/')
