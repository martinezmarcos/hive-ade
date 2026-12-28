import { useId, type CSSProperties, type ReactNode } from 'react'
import type { BotFace } from '@shared/contract'
import { secondColor, shade, type Piece } from '../state/origami'

/** One floating part. `white` ones show it with two sides. `far` is how much it moves: what is on top moves more. */
type Part = { d: string; far: number; white?: true }
type Model = { parts: Part[]; eyes: [number, number]; one?: true }

const ball = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`
const BASE: Part = { d: 'M15 54h34a4 4 0 0 1 0 8H15a4 4 0 0 1 0-8z', far: 0 }
const BODY: Part = { d: 'M27 40.500h10c1.300 0 2.300.8 2.700 2l1.900 6c.5 1.700-.7 3.300-2.500 3.300H24.900c-1.800 0-3-1.600-2.500-3.300l1.900-6c.4-1.200 1.400-2 2.700-2z', far: .5 }
const COLLAR: Part = { d: 'M21.500 33.500h21a2.500 2.500 0 0 1 0 5h-21a2.500 2.500 0 0 1 0-5z', far: 1, white: true }

/** From the bottom up, which is the order of the wave. */
const PIECES: Record<Piece, Model> = {
  pawn: { parts: [BASE, BODY, COLLAR, { d: ball(32, 19.500, 12), far: 2 }], eyes: [27.300, 19.500] },
  rook: {
    parts: [BASE, { d: 'M24 33h16a3 3 0 0 1 3 2.700l1.300 13a3 3 0 0 1-3 3.300H22.700a3 3 0 0 1-3-3.300l1.300-13a3 3 0 0 1 3-2.700z', far: .7, white: true },
      { d: 'M16 6h4.500A2.500 2.500 0 0 1 23 8.500V12h4.500V8.500A2.500 2.500 0 0 1 30 6h4a2.500 2.500 0 0 1 2.500 2.500V12H41V8.500A2.500 2.500 0 0 1 43.500 6H48a2.500 2.500 0 0 1 2.500 2.500V26a4.500 4.500 0 0 1-4.500 4.500H18a4.500 4.500 0 0 1-4.500-4.500V8.500A2.500 2.500 0 0 1 16 6z', far: 2 }], eyes: [26.500, 21.500]
  },
  bishop: { parts: [BASE, BODY, COLLAR, { d: 'M30.300 9.700a2.600 2.600 0 0 1 3.400 0C39.500 14.800 43 18.700 43 23.200c0 5-4.800 8.300-11 8.300s-11-3.300-11-8.300c0-4.500 3.500-8.400 9.300-13.500z', far: 2 }, { d: ball(32, 4.300, 2.900), far: 3.200, white: true }], eyes: [27.700, 23] },
  queen: {
    parts: [BASE, BODY, COLLAR, { d: 'M12.700 13.800c1-.6 2-.3 2.800.6l5.200 5.800 3.500-8.400c.8-1.800 2.800-1.700 3.700 0l4.100 7.400 4.100-7.400c.9-1.700 2.900-1.800 3.700 0l3.500 8.400 5.200-5.800c.8-.9 1.800-1.200 2.800-.6 1 .6 1.200 1.600.8 2.800l-4.300 12.200a4 4 0 0 1-3.800 2.700H20a4 4 0 0 1-3.800-2.700l-4.300-12.200c-.4-1.200-.2-2.200.8-2.800z', far: 1.900 },
      { d: ball(11.500, 8.500, 2.500), far: 2.800, white: true }, { d: ball(25, 5.500, 2.500), far: 3.200, white: true }, { d: ball(39, 5.500, 2.500), far: 3.200, white: true }, { d: ball(52.500, 8.500, 2.500), far: 2.800, white: true }], eyes: [27.300, 25.300]
  },
  king: {
    parts: [BASE, BODY, COLLAR, { d: 'M17 15.500c4.500-2.300 10.500-2.300 15 1.500 4.500-3.800 10.500-3.800 15-1.500 3 1.500 3.800 4.300 2.700 7.300l-2.400 6.200a4 4 0 0 1-3.800 2.500h-23a4 4 0 0 1-3.800-2.500l-2.400-6.200c-1.100-3-.3-5.800 2.700-7.300z', far: 1.900 },
      { d: 'M32 1a2 2 0 0 1 2 2v2.200h2.200a2 2 0 0 1 0 4H34v2a2 2 0 0 1-4 0v-2h-2.200a2 2 0 0 1 0-4H30V3a2 2 0 0 1 2-2z', far: 3.200, white: true }], eyes: [26.500, 23.500]
  },
  knight: {
    one: true, eyes: [27.500, 17.500],
    parts: [BASE, { d: 'M21 45.500h22a3 3 0 0 1 0 6H21a3 3 0 0 1 0-6z', far: .6, white: true },
      { d: 'M31.500 6.500c8.500.3 13.500 8.500 13.500 20 0 6-.8 11-2 14.500-.5 1.400-1.600 2-3 2H25c-3 0-4.200-2.500-2.900-5 1.900-3.800 6.900-6.300 7.900-10.500-3 1.600-5.500 2-7.500 3.500-1.700 1.300-2.500 3-5 2.800-3.500-.3-6-3.800-5.500-7 .3-2 1.800-3 3.200-4.800C18.500 17.800 19 13 23.500 9.800l-.3-4.600c0-1.300 1.300-1.900 2.300-1.100l3 2.500z', far: 1.800 },
      { d: 'M43 8.500c5.500 3.500 8.500 10.500 8.500 18.500 0 4-.6 7.500-1.600 10.500-.7 2-3 1.700-3-.4 0-10-.4-18.500-6-25.600-1.500-2 .1-4.200 2.100-3z', far: 2.600, white: true }]
  }
}
export const pieceEyes = (piece: Piece) => ({ eyes: PIECES[piece].eyes, one: PIECES[piece].one })

/** A piece in parts that float one over another. They ride a wave where `.bot-face` moves; `eyes` go with the head. */
export function ChessPiece({ piece, paper, color, eyes }: { piece: Piece; paper: BotFace['paper']; color: string; eyes: ReactNode }) {
  const id = useId().replace(/\W/g, '')
  const { parts } = PIECES[piece]
  const low = paper === 'blend' ? secondColor(color) : color
  const head = parts.reduce((best, part, i) => part.white ? best : i, 0)
  return <>
    <defs>
      {/* Over the whole piece, so the parts are of one thing. */}
      <linearGradient id={id + 'c'} gradientUnits="userSpaceOnUse" x1="16" y1="2" x2="46" y2="62"><stop stopColor={shade(color, .84)} /><stop offset=".45" stopColor={color} /><stop offset="1" stopColor={shade(low, paper === 'blend' ? .55 : .38)} /></linearGradient>
      <linearGradient id={id + 'w'} gradientUnits="userSpaceOnUse" x1="16" y1="0" x2="48" y2="60"><stop stopColor="#fffdf8" /><stop offset="1" stopColor="#c9c8d3" /></linearGradient>
      <linearGradient id={id + 'g'} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#fff" stopOpacity=".5" /><stop offset=".45" stopColor="#fff" stopOpacity="0" /></linearGradient>
    </defs>
    {parts.map(({ d, far, white }, i) => <g key={i} className="bot-part" style={{ '--far': -far, '--turn': i } as CSSProperties}>
      <path d={d} fill={`url(#${id}${white && paper === 'two-sided' ? 'w' : 'c'})`} />
      <path d={d} fill={`url(#${id}g)`} />
      {i === head && eyes}
    </g>)}
  </>
}
