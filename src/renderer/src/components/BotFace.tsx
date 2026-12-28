import type { ReactNode } from 'react'
import type { AgentId, BotFace as Face } from '@shared/contract'
import { useHarnesses } from '../state/harnesses'
import { AgentMark } from './AgentMark'

const BODIES: Record<Face['body'], string> = {
  cell: 'M10.600 7h10.800a3 3 0 0 1 2.600 1.500l4.100 7a3 3 0 0 1 0 3l-4.100 7a3 3 0 0 1-2.600 1.500H10.600A3 3 0 0 1 8 25.500l-4.100-7a3 3 0 0 1 0-3L8 8.500A3 3 0 0 1 10.600 7z',
  block: 'M11 7h10a6 6 0 0 1 6 6v8.500a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6V13a6 6 0 0 1 6-6z',
  dome: 'M16 6.500A11.500 11.500 0 0 1 27.500 18v5.500a4 4 0 0 1-4 4h-15a4 4 0 0 1-4-4V18A11.500 11.500 0 0 1 16 6.500z',
  round: 'M27.500 17.200a11.500 10.800 0 1 1-23 0 11.500 10.800 0 0 1 23 0z',
  capsule: 'M10.500 8.500h11a9.250 9.250 0 0 1 0 18.500h-11a9.250 9.250 0 0 1 0-18.500z',
  drop: 'M14.200 4.200a2.300 2.300 0 0 1 3.600 0C21.300 9 27 12.600 27 18.300a11 9.700 0 0 1-22 0C5 12.600 10.700 9 14.200 4.200z',
  shield: 'M8.500 6.500h15a4 4 0 0 1 4 4V17c0 5.400-4.700 8.900-9.900 10.900a4.500 4.500 0 0 1-3.200 0C9.200 25.900 4.500 22.400 4.500 17v-6.500a4 4 0 0 1 4-4z',
  bell: 'M11.500 7h9a4.500 4.500 0 0 1 4.400 3.500l2.600 12a4.100 4.100 0 0 1-4 5h-15a4.100 4.100 0 0 1-4-5l2.600-12A4.500 4.500 0 0 1 11.500 7z'
}

const line = (d: string, width = 2) => <path d={d} fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
const EYES: Record<Face['eyes'], ReactNode> = {
  dots: <><circle cx="12.300" cy="17" r="1.900" /><circle cx="19.700" cy="17" r="1.900" /></>,
  tall: <><rect x="11" y="14.200" width="2.800" height="5.600" rx="1.400" /><rect x="18.200" y="14.200" width="2.800" height="5.600" rx="1.400" /></>,
  happy: line('M10.500 18.200a2 2 0 0 1 3.800 0 M17.700 18.200a2 2 0 0 1 3.800 0'),
  sleepy: line('M10.700 17.300h3.200 M18.100 17.300h3.200'),
  wink: <><circle cx="12.300" cy="17" r="2" />{line('M18 17.200h3.400')}</>,
  lens: <><circle cx="16" cy="17" r="3.500" /><circle cx="16" cy="17" r="1.500" fill="#14181d" /></>,
  scan: <rect x="10.500" y="15.700" width="11" height="2.600" rx="1.300" />,
  keen: line('M10.800 15.700l3 2.200 M21.200 15.700l-3 2.200', 2.200),
  spark: line('M12.300 15v4 M10.300 17h4 M19.700 15v4 M17.700 17h4', 1.700)
}

const TOPS: Record<Face['top'], ReactNode> = {
  none: null,
  antenna: <>{line('M16 8V4', 1.800)}<circle cx="16" cy="3" r="2.100" /></>,
  feelers: <>{line('M12.500 8.500C12.300 6 11 4.600 9 4 M19.500 8.500c.2-2.500 1.500-3.900 3.500-4.500', 1.700)}<circle cx="8.700" cy="3.700" r="1.700" /><circle cx="23.300" cy="3.700" r="1.700" /></>,
  ears: <><path d="M5.500 12.500 6 5.200a1.500 1.500 0 0 1 2.500-1l5 4.300z" /><path d="M26.500 12.500 26 5.200a1.500 1.500 0 0 0-2.500-1l-5 4.300z" /></>,
  headset: <>{line('M4.500 15.500V14a11.500 10.500 0 0 1 23 0v1.500', 2)}<rect x="1.800" y="13.500" width="4.600" height="8" rx="2.200" /><rect x="25.600" y="13.500" width="4.600" height="8" rx="2.200" /></>,
  leaf: <><path d="M16 7.500C15.500 3.500 18.500 1 23 1.200c.3 4.200-2.700 6.800-7 6.300z" />{line('M16 9V7', 1.700)}</>,
  crown: <path d="M9.500 9V3.600a.8.8 0 0 1 1.300-.6l2.300 2 2.300-3a.8.8 0 0 1 1.200 0l2.300 3 2.300-2a.8.8 0 0 1 1.300.6V9z" />
}

/** A small robot with a visor. Its parts are vectors, so it is sharp in the sidebar and in the editor. */
export function BotFace({ face, size = 24 }: { face: Face; size?: number }) {
  const body = BODIES[face.body]
  return <svg className="bot-face" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <g fill={face.color} color={face.color} style={{ filter: 'brightness(.74)' }}>{TOPS[face.top]}</g>
    <path d={body} fill={face.color} />
    {/* The lower part in shade. A nested picture cuts it without needing an id. */}
    <svg y="22.500" width="32" height="9.500" viewBox="0 22.500 32 9.500"><path d={body} opacity=".16" /></svg>
    <rect x="7.500" y="12" width="17" height="10" rx="5" fill="#14181d" />
    <g fill="#f4f7fa" color="#f4f7fa">{EYES[face.eyes]}</g>
  </svg>
}

/** The face of the bot that works somewhere, or the mark of the agent when there is none or it was removed. */
export function WorkerMark({ botId, agent, size = 16 }: { botId?: string | null | undefined; agent?: AgentId | undefined; size?: number }) {
  const bot = useHarnesses(s => botId ? s.harnesses.find(h => h.id === botId) : undefined)
  return bot ? <BotFace face={bot.face} size={size + 2} /> : <AgentMark agent={agent} size={size} />
}
