import type { AgentId, BotFace as Face, BotPiece } from '@shared/contract'
import { useHarnesses } from '../state/harnesses'
import { AgentMark } from './AgentMark'

/** Two flat shapes each. The one that moves does it as the piece does on the board: across, slantwise or in a jump. */
const PIECES: Record<BotPiece, { still: string; moves: string; how: string }> = {
  king: { still: 'M12 31.500c6-5 14-5 20 0 6-5 14-5 20 0L47 56H17z', moves: 'M29 5h6v6h6v6h-6v6h-6v-6h-6v-6h6z', how: 'turn' },
  queen: { still: 'M9 20l12.500 13L32 20l10.500 13L55 20l-6 36H15z', moves: 'M27 10a5 5 0 1 0 10 0a5 5 0 1 0-10 0z', how: 'sway' },
  rook: { still: 'M18 31h28v25H18z', moves: 'M13 10h9v7h5.500v-7h9v7H42v-7h9v17H13z', how: 'across' },
  bishop: { still: 'M15 51h34v5H15z', moves: 'M32 7c10 9 15 16 15 24a15 15 0 0 1-30 0c0-8 5-15 15-24zM36.500 17.500 28 33l3.500 2 8.500-15.500z', how: 'slant' },
  knight: { still: 'M15 51h38v5H15z', moves: 'M29 8a21 21 0 0 1 21 21v18H22c0-7 7-9 9-15H12v-8z', how: 'jump' },
  pawn: { still: 'M14 56a18 18 0 0 1 36 0z', moves: 'M21.500 22a10.500 10.500 0 1 0 21 0a10.500 10.500 0 1 0-21 0z', how: 'hop' }
}

/** A chess piece in one color. It moves while `moving`, and under the pointer. */
export function BotFace({ face: { piece, color }, size = 24, moving = false }: { face: Face; size?: number; moving?: boolean }) {
  const { still, moves, how } = PIECES[piece]
  return <svg className={'bot-face' + (moving ? ' moving' : '')} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
    {/* The line only takes the edge off the corners. */}
    <g fill={color} stroke={color} strokeWidth="1.500" strokeLinejoin="round" fillRule="evenodd">
      <path d={still} /><path d={moves} className={'bot-part ' + how} />
    </g>
  </svg>
}

/** The face of the bot that works somewhere, or the mark of the agent when there is none or it was removed. */
export function WorkerMark({ botId, agent, size = 16, moving = false }: { botId?: string | null | undefined; agent?: AgentId | undefined; size?: number; moving?: boolean }) {
  const bot = useHarnesses(s => botId ? s.harnesses.find(h => h.id === botId) : undefined)
  return bot ? <BotFace face={bot.face} size={size + 2} moving={moving} /> : <AgentMark agent={agent} size={size} />
}
