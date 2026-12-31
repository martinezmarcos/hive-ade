import type { VoiceLanguage } from '@shared/contract'

/** `name` is also what it is called on disk. The size and the hash are of the file as it is downloaded. */
export type VoiceFile = { name: string; url: string; bytes: number; sha256: string }

// Both are fixed to one commit, so what runs here is always what was tested.
const MODELS = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models/'
const RUNTIME = 'https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/web/'

const file = (base: string, name: string, bytes: number, sha256: string): VoiceFile => ({ name, url: base + name, bytes, sha256 })

export const ENGINE = file(RUNTIME, 'tinyasr-relaxed.wasm', 881_201, '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d')
/** Finds where there is speech. */
export const SPEECH = file(MODELS, 'silero_vad.onnx.gz', 1_936_861, '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13')

const ENGLISH = file(MODELS, 'en-ru-uk.tzf.gz', 33_400_935, '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53')
const ROMANCE = file(MODELS, 'en-es-it-pt.tzf.gz', 32_201_841, '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20')
const FRENCH_GERMAN = file(MODELS, 'fr-de.tzf.gz', 32_274_593, 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226')

/** The second one has English too, but its author says to take English only from the first. */
export const MODEL_OF: Record<VoiceLanguage, VoiceFile> = {
  en: ENGLISH, es: ROMANCE, it: ROMANCE, pt: ROMANCE, fr: FRENCH_GERMAN, de: FRENCH_GERMAN
}

export const filesFor = (language: VoiceLanguage): VoiceFile[] => [ENGINE, SPEECH, MODEL_OF[language]]
