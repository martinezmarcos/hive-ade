import { OPENBOT_EXPRESSIONS, type OpenBotAvatar, type OpenBotShape } from '@shared/contract'

/** In the order OpenBot picks from. A drop is not one of its shapes any more: those seeds pick again. */
const SHAPES = ['cercle', 'galet', 'squircle', 'capsule', 'triangle', 'hexagone', 'nuage', null, 'carre', 'losange', 'pentagone'] as const
const KEPT = SHAPES.filter((shape) => shape !== null)
const COLORS = ['#e8483f', '#f08a24', '#f0b429', '#3ecf8e', '#2fbfa0', '#3b93f0', '#8b5cf6', '#e152b0']
const HUES: Record<number, string> = {
  0: '#e8483f', 30: '#f08a24', 55: '#f0b429', 100: '#8ece34', 150: '#3ecf8e', 185: '#2fbfa0', 215: '#3b93f0', 245: '#5d67ee', 280: '#8b5cf6', 320: '#e152b0'
}

/** FNV-1a, as OpenBot hashes a seed. */
function pick<T>(text: string, from: readonly T[]): T {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return from[(hash >>> 0) % from.length]!
}

/** The face OpenBot draws for an agent: it keeps a seed, and a colour only when the user chose one. */
export function avatarOf(seed: string, hue: unknown, color: unknown): OpenBotAvatar {
  const named = /:(fantome|meduse|poulpe):(?:face|flat):\d+$/.exec(seed)?.[1] as OpenBotShape | undefined
  return {
    shape: named ?? pick(`${seed}:shape`, SHAPES) ?? pick(`${seed}:shape:replacement`, KEPT),
    expression: pick(`${seed}:expression`, OPENBOT_EXPRESSIONS),
    color: typeof color === 'string' && /^#[\da-f]{6}$/i.test(color) ? color.toLowerCase() : ((typeof hue === 'number' && HUES[hue]) || pick(`${seed}:color`, COLORS))
  }
}
