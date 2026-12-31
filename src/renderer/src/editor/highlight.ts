import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightCode } from '@lezer/highlight'
import { colors } from './setup'

let mounted = false
/** The colours of the editor, for code that nobody edits. Null when the language is not known. */
export async function highlight(code: string, name: string): Promise<{ text: string; look: string }[] | null> {
  const found = LanguageDescription.matchLanguageName(languages, name, false) ?? LanguageDescription.matchFilename(languages, 'a.' + name)
  if (!found) return null
  const { language } = await found.load()
  if (!mounted) {
    // An editor adds these by itself, and there may be none on screen.
    document.head.append(Object.assign(document.createElement('style'), { textContent: colors.module?.getRules() ?? '' }))
    mounted = true
  }
  const out: { text: string; look: string }[] = []
  highlightCode(code, language.parser.parse(code), colors, (text, look) => out.push({ text, look }), () => out.push({ text: '\n', look: '' }))
  return out
}
