import { useMemo, type ReactNode } from 'react'
import type { AgentId, BotFace as Face } from '@shared/contract'
import { useHarnesses } from '../state/harnesses'
import { foldFace, isPiece, MODELS, type Animal } from '../state/origami'
import { AgentMark } from './AgentMark'
import { ChessPiece } from './ChessPiece'

const INK = '#17151b'
const stroke = (points: string) => <polyline points={points} fill="none" stroke={INK} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
const dot = (r = 2.8) => <circle r={r} fill={INK} />
const roof = stroke('-3.4,1.4 0,-1.8 3.4,1.4')
const shut = stroke('-3.2,.4 3.2,.4')
/** Around zero, the left one first. */
const MOODS: Record<Face['mood'], [ReactNode, ReactNode]> = {
  calm: [dot(), dot()], happy: [roof, roof], curious: [dot(2.3), dot(3.7)], wink: [dot(), shut], sleepy: [shut, shut],
  sharp: [<polygon key="l" points="-4,-2.6 3.8,.6 1.6,3 -2.2,2.4" fill={INK} />, <polygon key="r" points="4,-2.6 -3.8,.6 -1.6,3 2.2,2.4" fill={INK} />]
}

function Folded({ shape, paper, mood, color }: Face & { shape: Animal }) {
  const sides = useMemo(() => foldFace(shape, { paper, color }), [shape, paper, color])
  const [x, y] = MODELS[shape].eyes
  return <>
    {/* The line closes the hair between two sides. */}
    {sides.map(({ points, fill }, i) => <polygon key={i} points={points} fill={fill} stroke={fill} strokeWidth=".7" strokeLinejoin="round" />)}
    {MOODS[mood].map((eye, i) => <g key={i} transform={`translate(${i ? 64 - x : x} ${y})`}><g className="bot-eye">{eye}</g></g>)}
  </>
}

/** A chess piece in flat shapes, or an animal folded from paper. It moves while `moving`, and under the pointer. */
export function BotFace({ face, size = 24, moving = false }: { face: Face; size?: number; moving?: boolean }) {
  const { shape } = face
  return <svg className={'bot-face' + (moving ? ' moving' : '')} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
    {isPiece(shape) ? <ChessPiece piece={shape} color={face.color} /> : <Folded {...face} shape={shape} />}
  </svg>
}

/** The face of the bot that works somewhere, or the mark of the agent when there is none or it was removed. */
export function WorkerMark({ botId, agent, size = 16, moving = false }: { botId?: string | null | undefined; agent?: AgentId | undefined; size?: number; moving?: boolean }) {
  const bot = useHarnesses(s => botId ? s.harnesses.find(h => h.id === botId) : undefined)
  return bot ? <BotFace face={bot.face} size={size + 2} moving={moving} /> : <AgentMark agent={agent} size={size} />
}
