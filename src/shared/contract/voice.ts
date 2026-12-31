/** Languages dictation can write. One at a time: the model does not guess which one it hears. */
export const VOICE_LANGUAGES = { en: 'English', es: 'Spanish', pt: 'Portuguese', it: 'Italian', fr: 'French', de: 'German' } as const
export type VoiceLanguage = keyof typeof VOICE_LANGUAGES
export const VOICE_LANGUAGE_IDS = Object.keys(VOICE_LANGUAGES) as [VoiceLanguage, ...VoiceLanguage[]]

/** Samples a second of the audio for `voice.hear`. */
export const VOICE_RATE = 16_000
export const VOICE_MAX_SECONDS = 300

/** About the language in settings. */
export type VoiceState = {
  phase: 'missing' | 'downloading' | 'ready'
  /** While it downloads. */
  percent: number | null
  /** Size of what is still to be downloaded. */
  bytes: number
}
