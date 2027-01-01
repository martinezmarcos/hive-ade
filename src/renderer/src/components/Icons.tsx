import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import type { ButtonHTMLAttributes } from 'react'
const paths = {
  settings: 'M9 3h6l.6 2.5 2 .9L20 6l2 4-2 1.6v1.8l2 1.6-2 4-2.4-.4-2 .9L15 22H9l-.6-2.5-2-.9L4 19l-2-4 2-1.6v-1.8L2 10l2-4 2.4.4 2-.9z M15 12.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  left: 'M6.5 4h11A3.5 3.5 0 0 1 21 7.5v9a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 16.5v-9A3.5 3.5 0 0 1 6.5 4z M7 8v8',
  right: 'M6.5 4h11A3.5 3.5 0 0 1 21 7.5v9a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 16.5v-9A3.5 3.5 0 0 1 6.5 4z M17 8v8',
  folder: 'M3 9.500h18v7.300a3.200 3.200 0 0 1-3.200 3.200H6.200A3.200 3.200 0 0 1 3 16.800z',
  folderOpen: 'M7.300 10.500h13.100a1.800 1.800 0 0 1 1.700 2.300l-1.500 5a3.100 3.100 0 0 1-3 2.200H5.200a1.800 1.800 0 0 1-1.700-2.300l1.700-5.600a2.200 2.200 0 0 1 2.100-1.600z',
  warning: 'M10.300 5 3.600 16.500A2 2 0 0 0 5.300 19.500h13.400a2 2 0 0 0 1.700-3L13.700 5a2 2 0 0 0-3.400 0z M12 9.500v3.500 M12 16.200v.1',
  clock: 'M20.500 12a8.500 8.500 0 1 1-17 0 8.500 8.500 0 0 1 17 0 M12 7.500V12l3 2',
  inbox: 'M3.5 13.5 6 6.300A3 3 0 0 1 8.800 4.300h6.400A3 3 0 0 1 18 6.300l2.500 7.200v3.200a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3z M3.500 13.500H8l1.500 2.500h5l1.500-2.500h4.500',
  board: 'M5 4.500h3.500v15H5z M10.250 4.500h3.500v9.500h-3.500z M15.500 4.500H19v6h-3.500z',
  user: 'M15.500 8.500a3.500 3.500 0 1 1-7 0 3.500 3.500 0 0 1 7 0 M5 19.500c.6-3.200 3.400-5 7-5s6.400 1.800 7 5',
  link: 'M13.500 5H8a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-5.500 M15.500 4.500h4v4 M19.500 4.500l-8 8',
  plug: 'M9 3.500V8 M15 3.500V8 M6.500 8h11v3.500a5.500 5.500 0 0 1-11 0z M12 17v3.500',
  add: 'M12 5v14 M5 12h14',
  branch: 'M6.5 8.5v7 M17.5 8.5c0 4.5-4 4-7 4.5-2.5.4-4 1.2-4 2.5 M9 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0 M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0 M20 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
  shell: 'M6.5 4h11A3.5 3.5 0 0 1 21 7.5v9a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 16.5v-9A3.5 3.5 0 0 1 6.5 4z M7.5 9l2.8 3-2.8 3 M13 15h3.5',
  down: 'm7 10 5 5 5-5',
  up: 'm7 14 5-5 5 5',
  chevron: 'm9 6 6 6-6 6',
  bot: 'M9.500 7h5a4.500 4.500 0 0 1 4.500 4.500v3.500a4.500 4.500 0 0 1-4.500 4.500h-5A4.500 4.500 0 0 1 5 15v-3.500A4.500 4.500 0 0 1 9.500 7z M12 7V4 M9.700 12.500v1.500 M14.300 12.500v1.500',
  review: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-5H3V6a2 2 0 0 1 2-2z M7 9h10 M7 13h7',
  file: 'M13.5 3.5H8.5A3 3 0 0 0 5.5 6.5v11a3 3 0 0 0 3 3h7a3 3 0 0 0 3-3v-9z M13.5 3.5v3a2 2 0 0 0 2 2h3',
  check: 'm5 12 5 5 9-10',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5',
  undo: 'M4 9h10a5 5 0 0 1 0 10H9 M8 5 4 9l4 4',
  refresh: 'M20 11a8 8 0 1 0-2 6 M20 5v6h-6',
  pull: 'M12 4v14 M6 12l6 6 6-6',
  pullRequest: 'M9 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0 M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0 M20 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0 M6.5 8.5v7 M12 5.5h2a3.5 3.5 0 0 1 3.5 3.5v6.5',
  push: 'M12 20V6 M6 12l6-6 6 6',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  sparkle: 'M11 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z M19 16v5 M16.5 18.5h5',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1',
  close: 'm6 6 12 12 M18 6 6 18',
  minimize: 'M5 12h14',
  maximize: 'M8 5h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z',
  search: 'M15.8 15.8 20.5 20.5 M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
  files: 'M9 3.5h5.5l4.5 4.5v6.5a2.5 2.5 0 0 1-2.5 2.5H9a2.5 2.5 0 0 1-2.5-2.5V6A2.5 2.5 0 0 1 9 3.5z M14.5 3.5V8H19 M3.5 8v9.5a3 3 0 0 0 3 3H14',
  row: 'M6.5 4h11A3.5 3.5 0 0 1 21 7.5v9a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 16.5v-9A3.5 3.5 0 0 1 6.5 4z M12 4v16',
  column: 'M6.5 4h11A3.5 3.5 0 0 1 21 7.5v9a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 16.5v-9A3.5 3.5 0 0 1 6.5 4z M3 12h18',
  expand: 'M4 10V4h6 M20 14v6h-6',
  pin: 'm8 4 8 0-1 6 3 4H6l3-4z M12 14v6',
  collapse: 'M8 4.5l4 4 4-4 M8 19.5l4-4 4 4',
  back: 'm14 6-6 6 6 6',
  forward: 'm10 6 6 6-6 6',
  stats: 'M4 19h16 M7 15v-4 M12 15V5 M17 15V8',
  activity: 'M2 12h5l3-7 4 14 3-7h5',
  leaf: 'M4 5h16v14H4z M4 9h16',
  globe: 'M20.500 12a8.500 8.500 0 1 1-17 0 8.500 8.500 0 0 1 17 0 M3.500 12h17 M12 3.500c2.400 2.300 3.600 5.200 3.600 8.500s-1.200 6.200-3.600 8.500c-2.400-2.300-3.600-5.200-3.600-8.500s1.200-6.200 3.600-8.500z',
  point: 'M5 5l14.500 5.300-6.300 2.900-2.900 6.300z',
  microphone: 'M12 3.500a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3z M5.500 11.500a6.500 6.500 0 0 0 13 0 M12 18v3'
}
export type SymbolName = keyof typeof paths
/** Folders are solid, with the back and its tab darker than the front, so their colour is seen at 16 px. */
const FOLDER_BACK = 'M3 7.200A3.200 3.200 0 0 1 6.200 4h2.500a3 3 0 0 1 2.300 1.100l.8 1a1.800 1.800 0 0 0 1.400.7h4.600A3.200 3.200 0 0 1 21 10v6.800a3.200 3.200 0 0 1-3.200 3.200H6.200A3.200 3.200 0 0 1 3 16.800z'
export function Icon({ name, size = 16 }: { name: SymbolName; size?: number }) {
  const folder = name === 'folder' || name === 'folderOpen'
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3 : 1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {folder ? <g fill="currentColor" stroke="none"><path d={FOLDER_BACK} opacity={0.5} /><path d={paths[name]} /></g> : <path d={paths[name]} />}
    </svg>
  )
}
export function Tool({
  icon,
  title,
  hintSide = 'bottom',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: SymbolName; title: string; hintSide?: 'bottom' | 'right' }) {
  // `hint()` writes "What it does · Keys".
  const [label, keys] = title.split(' · ')
  return (
    <Tooltip delay={450}>
      <TooltipTrigger type="button" {...props} className={'tool ' + (props.className ?? '')} aria-label={title}>
        <Icon name={icon} />
        {children}
      </TooltipTrigger>
      <TooltipContent side={hintSide} sideOffset={hintSide === 'right' ? 18 : 5} collisionPadding={6}>
        {label}
        {keys && <kbd>{keys}</kbd>}
      </TooltipContent>
    </Tooltip>
  )
}
