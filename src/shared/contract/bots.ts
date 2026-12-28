// The faces of bots, drawn by Hive: animals folded from paper, and chess pieces in parts that float.

export const BOT_ANIMALS = ['cat', 'fox', 'rabbit', 'bear', 'owl', 'frog', 'elephant', 'dog', 'mouse', 'deer', 'lion', 'penguin'] as const
export const BOT_PIECES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'] as const
export const BOT_SHAPES = [...BOT_ANIMALS, ...BOT_PIECES] as const
/** `blend` goes from its color to the next one, `tones` stays in it, and `two-sided` has white in some parts. */
export const BOT_PAPERS = ['blend', 'tones', 'two-sided'] as const
export const BOT_MOODS = ['calm', 'happy', 'curious', 'wink', 'sleepy', 'sharp'] as const
export const BOT_COLORS = ['#f2a93b', '#ee6a3a', '#ec7fa3', '#d65fb5', '#b59af0', '#5f80f0', '#4fa3e0', '#2fb5a6', '#58b86a', '#e0a35c', '#c08457', '#7f93b8'] as const

export type BotFace = {
  shape: (typeof BOT_SHAPES)[number]
  paper: (typeof BOT_PAPERS)[number]
  mood: (typeof BOT_MOODS)[number]
  /** #rrggbb. */
  color: string
}

const COLORS: Record<BotFace['shape'], string> = {
  cat: '#f2a93b', fox: '#ee6a3a', rabbit: '#b59af0', bear: '#c08457', owl: '#4fa3e0', frog: '#58b86a', elephant: '#7f93b8', dog: '#e0a35c', mouse: '#ec7fa3',
  deer: '#cf8a4e', lion: '#f0b035', penguin: '#5f80f0', king: '#f2a93b', queen: '#d65fb5', rook: '#2fb5a6', bishop: '#b59af0', knight: '#5f80f0', pawn: '#ee6a3a'
}
export const faceOf = (shape: BotFace['shape']): BotFace => ({ shape, paper: 'blend', mood: 'calm', color: COLORS[shape] })
/** One of each, to choose from. Any part can be changed after. */
export const BOT_FACES: BotFace[] = BOT_SHAPES.map(faceOf)

/** Always the same one for the same text, for bots that never chose. */
export function faceFor(seed: string): BotFace {
  let hash = 0x811c9dc5
  for (const letter of seed) hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193)
  // The low bits of short texts look alike.
  return BOT_FACES[((hash ^ (hash >>> 15)) >>> 0) % BOT_FACES.length]!
}
