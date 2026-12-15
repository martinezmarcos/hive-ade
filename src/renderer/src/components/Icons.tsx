import type { ButtonHTMLAttributes } from 'react'
const paths = {
  hive: 'M12 2 21 7v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5v5l-4.5 2.5',
  left: 'M3 4h18v16H3z M9 4v16',
  right: 'M3 4h18v16H3z M15 4v16',
  folder: 'M3 7V5h6l2 2h10v12H3z',
  add: 'M12 5v14 M5 12h14',
  branch: 'M7 8v9 M8 15c7 0 9-2 9-7 M7 4a2 2 0 1 0 .1 0 M7 17a2 2 0 1 0 .1 0 M17 4a2 2 0 1 0 .1 0',
  shell: 'M4 5h16v14H4z M7 9l3 3-3 3 M12 15h4',
  agent: 'M8 7h8l3 5-3 5H8l-3-5z M10 12h4',
  down: 'm7 10 5 5 5-5',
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
