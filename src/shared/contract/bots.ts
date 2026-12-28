// The faces of bots: animals drawn by Hive, so a face is only what it is made of.

export const BOT_ANIMALS = ['cat', 'bear', 'fox', 'rabbit', 'frog', 'owl', 'penguin', 'bee', 'koala', 'dog', 'pig', 'octopus', 'chick', 'axolotl'] as const
export const BOT_MOODS = ['calm', 'happy', 'curious', 'surprised', 'wink', 'sleepy', 'grumpy', 'proud'] as const
export const BOT_COLORS = ['#f5b53d', '#f0763c', '#f290ab', '#e8679f', '#a27bf0', '#4f7fe0', '#3fa9f0', '#2fb9a4', '#6cc164', '#d99b5b', '#a98467', '#93a3b8'] as const

export type BotFace = {
  animal: (typeof BOT_ANIMALS)[number]
  mood: (typeof BOT_MOODS)[number]
  /** #rrggbb. */
  color: string
}

const face = (animal: BotFace['animal'], mood: BotFace['mood'], color: string): BotFace => ({ animal, mood, color })
/** One of each animal, to choose from. Any part can be changed after. */
export const BOT_FACES: BotFace[] = [
  face('cat', 'calm', '#f5b53d'), face('bear', 'calm', '#b9835a'), face('fox', 'wink', '#f0763c'), face('rabbit', 'calm', '#c9b3ea'), face('frog', 'happy', '#6cc164'),
  face('owl', 'surprised', '#a98467'), face('penguin', 'calm', '#4f7fe0'), face('bee', 'happy', '#f7c52e'), face('koala', 'sleepy', '#93a3b8'), face('dog', 'curious', '#d99b5b'),
  face('pig', 'proud', '#f290ab'), face('octopus', 'calm', '#a27bf0'), face('chick', 'surprised', '#ffd34d'), face('axolotl', 'happy', '#f59bb0')
]
export const faceOf = (animal: BotFace['animal']): BotFace => BOT_FACES.find((f) => f.animal === animal)!

/** Always the same one for the same text, for bots that never chose. */
export function faceFor(seed: string): BotFace {
  const pick = <T>(part: string, from: readonly T[]): T => {
    let hash = 0x811c9dc5
    for (const letter of `${part}:${seed}`) hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193)
    // The low bits of short texts look alike.
    return from[((hash ^ (hash >>> 15)) >>> 0) % from.length]!
  }
  return { ...pick('animal', BOT_FACES), mood: pick('mood', ['calm', 'happy', 'curious', 'wink'] as const) }
}
