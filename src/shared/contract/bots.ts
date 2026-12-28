// The faces of bots: chess pieces in flat shapes, drawn by Hive.

export const BOT_PIECES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'] as const
export type BotPiece = (typeof BOT_PIECES)[number]
export const BOT_COLORS = ['#e9a13b', '#e8734a', '#e06a7d', '#d9679f', '#b06fd6', '#9a86e8', '#5b86ee', '#3f9fd8', '#36ab98', '#5fae5c', '#c08457', '#8494ad'] as const
/** `color` is #rrggbb. */
export type BotFace = { piece: BotPiece; color: string }

const COLORS: Record<BotPiece, string> = { king: '#e9a13b', queen: '#d9679f', rook: '#36ab98', bishop: '#9a86e8', knight: '#5b86ee', pawn: '#e8734a' }
export const faceOf = (piece: BotPiece, color = COLORS[piece]): BotFace => ({ piece, color })
/** For new bots: every piece in its color first, and then in the others. */
export const BOT_FACES: BotFace[] = [
  ...BOT_PIECES.map((piece) => faceOf(piece)),
  ...BOT_COLORS.flatMap((color) => BOT_PIECES.filter((piece) => COLORS[piece] !== color).map((piece) => faceOf(piece, color)))
]

/** Always the same one for the same text, for bots that never chose. */
export function faceFor(seed: string): BotFace {
  let hash = 0x811c9dc5
  for (const letter of seed) hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193)
  // The low bits of short texts look alike.
  return BOT_FACES[((hash ^ (hash >>> 15)) >>> 0) % BOT_FACES.length]!
}
