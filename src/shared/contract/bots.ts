// The faces of bots. Drawn by Hive, so a face is only the names of its parts.

export const BOT_BODIES = ['cell', 'block', 'dome', 'round', 'capsule', 'drop', 'shield', 'bell'] as const
export const BOT_EYES = ['dots', 'tall', 'happy', 'sleepy', 'wink', 'lens', 'scan', 'keen', 'spark'] as const
export const BOT_TOPS = ['none', 'antenna', 'feelers', 'ears', 'headset', 'leaf', 'crown'] as const
export const BOT_COLORS = ['#f2b134', '#f0785a', '#e8679f', '#9a7cf2', '#5f80f5', '#3fa9f0', '#2fb9a4', '#62b85f', '#c99a6b', '#8b97a9'] as const

export type BotFace = {
  body: (typeof BOT_BODIES)[number]
  eyes: (typeof BOT_EYES)[number]
  top: (typeof BOT_TOPS)[number]
  /** #rrggbb. */
  color: string
}

const face = (body: BotFace['body'], eyes: BotFace['eyes'], top: BotFace['top'], color: number): BotFace => ({ body, eyes, top, color: BOT_COLORS[color]! })
/** To choose from. Any part can be changed after. */
export const BOT_FACES: BotFace[] = [
  face('cell', 'dots', 'feelers', 0), face('block', 'happy', 'antenna', 4), face('dome', 'lens', 'none', 1), face('round', 'wink', 'headset', 6),
  face('capsule', 'scan', 'antenna', 3), face('drop', 'tall', 'none', 5), face('shield', 'keen', 'none', 9), face('bell', 'sleepy', 'leaf', 7),
  face('block', 'spark', 'ears', 2), face('cell', 'lens', 'crown', 3), face('dome', 'happy', 'feelers', 8), face('round', 'tall', 'ears', 1)
]

/** Always the same one for the same text, for bots that never chose. */
export function faceFor(seed: string): BotFace {
  const pick = <T>(part: string, from: readonly T[]): T => {
    let hash = 0x811c9dc5
    for (const letter of `${part}:${seed}`) hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193)
    // The low bits of short texts look alike.
    return from[((hash ^ (hash >>> 15)) >>> 0) % from.length]!
  }
  return { body: pick('body', BOT_BODIES), eyes: pick('eyes', BOT_EYES), top: pick('top', BOT_TOPS), color: pick('color', BOT_COLORS) }
}
