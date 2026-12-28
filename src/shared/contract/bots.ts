// The faces of bots, drawn by Hive: chess pieces in flat shapes, and animals folded from paper.

export const BOT_ANIMALS = ['cat', 'fox', 'rabbit', 'bear', 'owl', 'frog', 'elephant', 'dog', 'mouse', 'deer', 'lion', 'penguin'] as const
export const BOT_PIECES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'] as const
export const BOT_SHAPES = [...BOT_PIECES, ...BOT_ANIMALS] as const
/** Of animals. `blend` goes from its color to the next one, `tones` stays in it, and `two-sided` shows the white back of the paper. */
export const BOT_PAPERS = ['blend', 'tones', 'two-sided'] as const
/** Of animals: pieces have no eyes. */
export const BOT_MOODS = ['calm', 'happy', 'curious', 'wink', 'sleepy', 'sharp'] as const
export const BOT_COLORS = ['#e9a13b', '#e8734a', '#e06a7d', '#d9679f', '#b06fd6', '#9a86e8', '#5b86ee', '#3f9fd8', '#36ab98', '#5fae5c', '#c08457', '#8494ad'] as const

export type BotFace = {
  shape: (typeof BOT_SHAPES)[number]
  paper: (typeof BOT_PAPERS)[number]
  mood: (typeof BOT_MOODS)[number]
  /** #rrggbb. */
  color: string
}

const COLORS: Record<BotFace['shape'], string> = {
  cat: '#f2a93b', fox: '#ee6a3a', rabbit: '#b59af0', bear: '#c08457', owl: '#4fa3e0', frog: '#58b86a', elephant: '#7f93b8', dog: '#e0a35c', mouse: '#ec7fa3',
  deer: '#cf8a4e', lion: '#f0b035', penguin: '#5f80f0', king: '#e9a13b', queen: '#d9679f', rook: '#36ab98', bishop: '#9a86e8', knight: '#5b86ee', pawn: '#e8734a'
}
export const faceOf = (shape: BotFace['shape']): BotFace => ({ shape, paper: 'blend', mood: 'calm', color: COLORS[shape] })
/** For new bots: every piece in its color first, and then in the others. */
export const BOT_FACES: BotFace[] = [...BOT_PIECES.map(faceOf), ...BOT_COLORS.flatMap((color) => BOT_PIECES.map((shape) => ({ ...faceOf(shape), color })).filter((face) => face.color !== COLORS[face.shape]))]

/** Always the same one for the same text, for bots that never chose. */
export function faceFor(seed: string): BotFace {
  let hash = 0x811c9dc5
  for (const letter of seed) hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193)
  // The low bits of short texts look alike.
  return BOT_FACES[((hash ^ (hash >>> 15)) >>> 0) % BOT_FACES.length]!
}
