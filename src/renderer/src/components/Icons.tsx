import type { ButtonHTMLAttributes } from 'react'
const paths = {
  left: 'M3 4h18v16H3z M9 4v16',
  right: 'M3 4h18v16H3z M15 4v16',
  folder: 'M3 7V5h6l2 2h10v12H3z',
  add: 'M12 5v14 M5 12h14',
  branch: 'M7 8v9 M8 15c7 0 9-2 9-7 M7 4a2 2 0 1 0 .1 0 M7 17a2 2 0 1 0 .1 0 M17 4a2 2 0 1 0 .1 0',
  shell: 'M4 5h16v14H4z M7 9l3 3-3 3 M12 15h4',
  down: 'm7 10 5 5 5-5',
  up: 'm7 14 5-5 5 5',
  chevron: 'm9 6 6 6-6 6',
  file: 'M6 3h8l5 5v13H6z M14 3v5h5',
  check: 'm5 12 5 5 9-10',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5',
  undo: 'M4 9h10a5 5 0 0 1 0 10H9 M8 5 4 9l4 4',
  refresh: 'M20 11a8 8 0 1 0-2 6 M20 5v6h-6',
  pull: 'M12 4v14 M6 12l6 6 6-6',
  push: 'M12 20V6 M6 12l6-6 6 6',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  sparkle: 'M11 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z M19 16v5 M16.5 18.5h5',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1',
  close: 'm6 6 12 12 M18 6 6 18',
  minimize: 'M5 12h14',
  maximize: 'M5 5h14v14H5z',
  search: 'M16 16l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
  files: 'M8 3h8l4 4v12H8z M4 7v14h11 M15 3v5h5',
  row: 'M3 4h18v16H3z M12 4v16',
  column: 'M3 4h18v16H3z M3 12h18',
  expand: 'M4 10V4h6 M20 14v6h-6',
  pin: 'm8 4 8 0-1 6 3 4H6l3-4z M12 14v6',
  collapse: 'm8 4 4 4 4-4 M8 20l4-4 4 4',
  back: 'm14 6-6 6 6 6',
  forward: 'm10 6 6 6-6 6',
  activity: 'M2 12h5l3-7 4 14 3-7h5',
  leaf: 'M4 5h16v14H4z M4 9h16'
}
export type SymbolName = keyof typeof paths
export function Icon({ name, size = 16 }: { name: SymbolName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
export function Tool({
  icon,
  title,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: SymbolName; title: string }) {
  return (
    <button
      type="button"
      {...props}
      className={'tool ' + (props.className ?? '')}
      title={title}
      aria-label={title}
    >
      <Icon name={icon} />
    </button>
  )
}
