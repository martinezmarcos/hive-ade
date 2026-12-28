import { useId, type ReactNode } from 'react'
import type { AgentId, BotFace as Face } from '@shared/contract'
import { useHarnesses } from '../state/harnesses'
import { AgentMark } from './AgentMark'

const INK = '#1d1a20'
/** Towards white above zero, and towards a deep version of itself below. */
function tone(hex: string, by: number) {
  const n = Number.parseInt(hex.slice(1), 16)
  const to = by > 0 ? [255, 255, 255] : [28, 12, 48]
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map((v, i) => Math.round(v + (to[i]! - v) * Math.abs(by)).toString(16).padStart(2, '0')).join('')
}

type Paint = { body: string; back: string; cream: string; deep: string; pink: string }
type Drawing = {
  /** Ears and what else is behind the head. */
  back?: (p: Paint) => ReactNode
  head: string
  /** On the head, under the eyes. */
  front?: (p: Paint) => ReactNode
  /** Half the distance between the eyes, their height, and their size. */
  eyes: [number, number, number]
  mouth?: [number, number] | null
}
const both = (shape: ReactNode) => <>{shape}<g transform="matrix(-1 0 0 1 64 0)">{shape}</g></>
const ROUND = 'M32 13c15 0 24 9.500 24 22.500S46.500 58 32 58 8 48.500 8 35.500 17 13 32 13z'
const nose = (y: number, rx = 3.200, ry = 2.300) => <ellipse cx="32" cy={y} rx={rx} ry={ry} fill={INK} />

const ANIMALS: Record<Face['animal'], Drawing> = {
  cat: {
    back: p => both(<><path d="M10 33 9.500 9.500C9.400 6.200 12.300 5 14.800 7L29 18z" fill={p.back} /><path d="M14 23l-.4-9.200c0-1.300 1-1.700 2-.9l7.400 6z" fill={p.pink} /></>),
    head: 'M32 15c15 0 25 8 25 21S47 58 32 58 7 49 7 36s10-21 25-21z', eyes: [11, 35, 1], mouth: [45, 1],
    front: () => <path d="M29.700 41.500h4.600c.9 0 1.300 1 .7 1.600l-2.200 2.100a1.200 1.200 0 0 1-1.600 0L29 43.100c-.6-.6-.2-1.600.7-1.600z" fill={INK} />
  },
  bear: {
    back: p => both(<><circle cx="14" cy="17.500" r="9.500" fill={p.back} /><circle cx="14.500" cy="18" r="5" fill={p.deep} /></>),
    head: ROUND, eyes: [11.500, 33, .95], mouth: [47.500, .8], front: p => <><ellipse cx="32" cy="45" rx="11" ry="8.500" fill={p.cream} />{nose(41.500, 4, 2.800)}</>
  },
  fox: {
    back: p => both(<><path d="M9 34 7 8.500C6.800 5.300 9.800 4.400 12 6.500L29 22z" fill={p.back} /><path d="M12.300 22 11.500 13c0-1.200.9-1.500 1.800-.7L22 20z" fill={p.deep} /></>),
    head: 'M32 16c15 0 26 7 26 17.500C58 45 41 58.500 32 58.500S6 45 6 33.500C6 23 17 16 32 16z', eyes: [11.500, 34.500, .95], mouth: null,
    front: p => <><path d="M6.500 37C16 35.500 27 40 32 50c5-10 16-14.500 25.500-13C54.500 48 40.500 58.500 32 58.500S9.500 48 6.500 37z" fill={p.cream} />{nose(51.500, 3.700, 2.700)}</>
  },
  rabbit: {
    back: p => both(<><path d="M22.500 27C15 22 12.500 2 19 1.500 25.500 1 29 13 28.500 25z" fill={p.back} /><path d="M22.800 20c-3.700-4.500-5-14-3.200-14.200 2.500-.2 5 7.700 5 14.200z" fill={p.pink} /></>),
    head: 'M32 21c13.500 0 22.500 7.500 22.500 18.800S45.500 59 32 59 9.500 51.100 9.500 39.800 18.500 21 32 21z', eyes: [10.500, 39, .95], mouth: [48, .9], front: p => <path d="M29.800 45h4.400c.9 0 1.300 1 .6 1.600l-2 1.900a1.200 1.200 0 0 1-1.600 0l-2-1.900c-.7-.6-.3-1.600.6-1.600z" fill={p.deep} />
  },
  frog: {
    back: p => both(<circle cx="17.500" cy="19" r="11" fill={p.body} />),
    head: 'M32 18c16 0 27 7.500 27 20S48.500 57 32 57 5 50.500 5 38s11-20 27-20z', eyes: [14.500, 19, 1.100], mouth: null,
    front: p => <><path d="M19 42.500c7 6.500 19 6.500 26 0" fill="none" stroke={INK} strokeWidth="2.800" strokeLinecap="round" />{both(<circle cx="12.500" cy="39" r="3.500" fill={p.deep} opacity=".35" />)}</>
  },
  owl: {
    back: p => both(<path d="M9 28C7 20 7 11 10 8c4 0 12 5 15 9z" fill={p.back} />),
    head: 'M32 13.500c15.500 0 24.500 9 24.500 22.500S47 58 32 58 7.500 49.500 7.500 36 16.500 13.500 32 13.500z', eyes: [11, 33.500, 1.100], mouth: null,
    front: p => <>{both(<circle cx="21" cy="33.500" r="11.800" fill={p.cream} />)}<path d="M28.500 40.500c0-2 7-2 7 0 0 2.500-2.200 6-3.500 6s-3.500-3.500-3.500-6z" fill="#f39a2d" /></>
  },
  penguin: {
    head: 'M32 8c15 0 24 11 24 26S46.500 58 32 58 8 49 8 34 17 8 32 8z', eyes: [9, 32, .95], mouth: null,
    front: p => <><path d="M32 25c3-6.500 18.500-6 18.500 8.500C50.500 46 43 54 32 54s-18.500-8-18.500-20.500C13.500 19 29 18.500 32 25z" fill={p.cream} /><path d="M26.500 40.500c0-3 11-3 11 0 0 2.500-3.700 5-5.500 5s-5.500-2.500-5.500-5z" fill="#f39a2d" /></>
  },
  bee: {
    back: p => <>{both(<ellipse cx="8.500" cy="33" rx="7.500" ry="10.500" transform="rotate(-18 8.500 33)" fill="#fff" opacity=".72" />)}{both(<><path d="M25 17C24 10 20.500 7 17 6.500" fill="none" stroke={INK} strokeWidth="2.800" strokeLinecap="round" /><circle cx="16" cy="6.500" r="3.400" fill={p.deep} /></>)}</>,
    head: 'M32 14c14 0 22 9 22 22S46 59 32 59 10 49 10 36s8-22 22-22z', eyes: [9.500, 30.500, 1], mouth: [37, .9],
    front: () => <><path d="M11.200 44h41.600a24 24 0 0 1-3.600 6.500H14.800A24 24 0 0 1 11.200 44z" fill={INK} opacity=".88" /><path d="M20.500 55.500h23c-3 2.200-7 3.500-11.500 3.500s-8.500-1.300-11.500-3.500z" fill={INK} opacity=".88" /></>
  },
  koala: {
    back: p => both(<><circle cx="11.500" cy="23" r="11.500" fill={p.back} /><circle cx="12" cy="24" r="6.500" fill={p.cream} /></>),
    head: ROUND, eyes: [12.500, 34, .95], mouth: [51, .7], front: () => <path d="M32 33.500c4 0 5.500 3.500 5.500 7.500s-2 7-5.500 7-5.500-3-5.500-7 1.500-7.500 5.500-7.500z" fill={INK} />
  },
  dog: {
    head: ROUND, eyes: [11, 33.500, .95], mouth: [48, 1],
    front: p => <><path d="M34 14c12-1 21 7 21.800 19-3 7-15 9-19.500 3S31 18 34 14z" fill={p.cream} opacity=".8" /><ellipse cx="32" cy="45.500" rx="10.500" ry="8" fill={p.cream} />{nose(41.800, 4.200, 3)}{both(<path d="M19 14.500C9 12.500 3 22 3.500 34c.3 6.500 2.500 10.500 6 10.500 6 0 8-8 8.500-16 .3-5 .5-10 1-14z" fill={p.back} />)}</>
  },
  pig: {
    back: p => both(<path d="M9.500 27C7 18 8 10 11 8.500c4-1.500 12 4 15 9.500z" fill={p.back} />),
    head: ROUND, eyes: [12, 32, .95], mouth: null,
    front: p => <><ellipse cx="32" cy="44" rx="10.500" ry="8" fill={p.back} />{both(<ellipse cx="28.300" cy="44" rx="1.900" ry="2.900" fill={p.deep} />)}</>
  },
  octopus: {
    head: 'M32 7c14 0 23 9.500 23 23 0 6 2 10 4 14 2.300 4.500-1 9.500-5.500 9-2.500-.3-4-1.700-5.200-3.200-.6 4.500-3.300 7.700-7.300 7.700-4 0-6.500-2.700-7.500-6h-3c-1 3.300-3.500 6-7.500 6s-6.700-3.200-7.300-7.700C14.500 51.300 13 52.700 10.500 53 6 53.500 2.700 48.500 5 44c2-4 4-8 4-14C9 16.500 18 7 32 7z',
    eyes: [10, 30, 1.050], mouth: [40, 1], front: p => both(<circle cx="14.500" cy="37" r="3.300" fill={p.deep} opacity=".3" />)
  },
  chick: {
    back: p => <path d="M31 17c-6-3-8-8-6.500-11 3 .3 5 2.500 6 5C30 6.500 32 3 35 2c2 3.500 1.500 7 0 9.500 2-1.700 4.500-2.500 7-1.500-.5 4-4.500 7-8 7z" fill={p.back} />,
    head: ROUND, eyes: [12, 33.500, 1], mouth: null,
    front: p => <><path d="M25.500 40c0-3.200 13-3.200 13 0 0 3-4.300 6.500-6.500 6.500S25.500 43 25.500 40z" fill="#f08a1d" />{both(<circle cx="14" cy="42" r="3.600" fill={p.deep} opacity=".25" />)}</>
  },
  axolotl: {
    back: p => both(<g fill="none" stroke={p.deep} strokeWidth="5" strokeLinecap="round"><path d="M14 27 5.500 17" /><path d="M11 35 2.800 31.500" /><path d="M12 43 4.500 46" /></g>),
    head: 'M32 16c15 0 24 7.500 24 20S46.500 56 32 56 8 48.500 8 36s9-20 24-20z', eyes: [15, 34.500, .85], mouth: null,
    front: p => <><path d="M25 42c3.500 4 10.500 4 14 0" fill="none" stroke={INK} strokeWidth="2.600" strokeLinecap="round" />{both(<circle cx="15" cy="43.500" r="3.200" fill={p.deep} opacity=".4" />)}</>
  }
}

const curve = (d: string) => <path d={d} fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
const oval = (rx = 3.700, ry = 5) => <><ellipse rx={rx} ry={ry} fill={INK} /><circle cx={rx * .3} cy={-ry * .42} r={rx * .36} fill="#fff" /></>
/** Around zero, the left one first. */
const MOODS: Record<Face['mood'], [ReactNode, ReactNode]> = {
  calm: [oval(), oval()],
  happy: [curve('M-4.200 1.800c1.200-4.300 7.200-4.300 8.400 0'), curve('M-4.200 1.800c1.200-4.300 7.200-4.300 8.400 0')],
  curious: [oval(3.300, 4.300), oval(4.700, 6.200)],
  surprised: [oval(5.200, 5.800), oval(5.200, 5.800)],
  wink: [oval(), curve('M-4.200 1.500c1.200-3.500 7.200-3.500 8.400 0')],
  sleepy: [curve('M-4.200-.5c1.200 3.500 7.200 3.500 8.400 0'), curve('M-4.200-.5c1.200 3.500 7.200 3.500 8.400 0')],
  grumpy: [<>{oval(3.700, 4.400)}{curve('M-5.500-6.800 4-3.800')}</>, <>{oval(3.700, 4.400)}{curve('M5.500-6.800-4-3.800')}</>],
  proud: [<><path d="M-4.500-1h9a4.500 4.500 0 0 1-9 0z" fill={INK} />{curve('M-4.800-1h9.600')}</>, <><path d="M-4.500-1h9a4.500 4.500 0 0 1-9 0z" fill={INK} />{curve('M-4.800-1h9.600')}</>]
}

/** The head of an animal with some volume. It is made of vectors, so it is sharp in the sidebar and in the editor. */
export function BotFace({ face, size = 24 }: { face: Face; size?: number }) {
  const id = useId().replace(/\W/g, '')
  const { back, head, front, eyes: [apart, high, scale], mouth } = ANIMALS[face.animal]
  const paint: Paint = { body: `url(#${id}b)`, back: `url(#${id}a)`, cream: tone(face.color, .78), deep: tone(face.color, -.38), pink: tone(face.color, .5) }
  const [left, right] = MOODS[face.mood]
  return <svg className="bot-face" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <radialGradient id={id + 'b'} gradientUnits="userSpaceOnUse" cx="24" cy="19" r="44"><stop stopColor={tone(face.color, .3)} /><stop offset=".45" stopColor={face.color} /><stop offset="1" stopColor={tone(face.color, -.3)} /></radialGradient>
      <linearGradient id={id + 'a'} gradientUnits="userSpaceOnUse" x1="0" y1="4" x2="0" y2="44"><stop stopColor={tone(face.color, .08)} /><stop offset="1" stopColor={tone(face.color, -.26)} /></linearGradient>
    </defs>
    {back?.(paint)}
    <path d={head} fill={paint.body} />
    {front?.(paint)}
    <g transform={`translate(${32 - apart} ${high}) scale(${scale})`}>{left}</g>
    <g transform={`translate(${32 + apart} ${high}) scale(${scale})`}>{right}</g>
    {mouth && <path transform={`translate(32 ${mouth[0]}) scale(${mouth[1]})`} d="M-5.500 0c.8 3 4.700 3 5.500 0 .8 3 4.700 3 5.500 0" fill="none" stroke={INK} strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" />}
  </svg>
}

/** The face of the bot that works somewhere, or the mark of the agent when there is none or it was removed. */
export function WorkerMark({ botId, agent, size = 16 }: { botId?: string | null | undefined; agent?: AgentId | undefined; size?: number }) {
  const bot = useHarnesses(s => botId ? s.harnesses.find(h => h.id === botId) : undefined)
  return bot ? <BotFace face={bot.face} size={size + 2} /> : <AgentMark agent={agent} size={size} />
}
