import { bindingsFor, parseChord, type ActionId, type KeyPlatform } from '@shared/contract'

export function withChords(
  overrides: Record<string, string[]>,
  action: ActionId,
  chords: readonly string[],
  platform: KeyPlatform
) {
  const key = (s: string) => JSON.stringify(parseChord(s, platform))
  const unique = [...new Map(chords.map((s) => [key(s), s])).values()]
  const defaults = bindingsFor(action, platform)
  const next = { ...overrides }
  if (unique.length === defaults.length && defaults.every((s) => unique.some((c) => key(c) === key(s))))
    delete next[action]
  else next[action] = unique
  return next
}
