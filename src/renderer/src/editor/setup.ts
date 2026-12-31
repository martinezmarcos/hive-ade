import { closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  LanguageDescription,
  syntaxHighlighting
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightWhitespace,
  keymap,
  lineNumbers,
  ViewPlugin
} from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

export { EditorSelection, EditorState } from '@codemirror/state'
export { EditorView } from '@codemirror/view'

// Colors are CSS variables, so a theme change repaints without touching the editor.
export const colors = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--syn-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp, t.inserted], color: 'var(--syn-string)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.name)], color: 'var(--syn-number)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: 'var(--syn-function)' },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: 'var(--syn-type)' },
  { tag: [t.propertyName, t.attributeName, t.definition(t.propertyName)], color: 'var(--syn-property)' },
  { tag: [t.comment, t.meta], color: 'var(--faint)', fontStyle: 'italic' },
  { tag: [t.heading, t.strong], fontWeight: '650' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: 'var(--accent-ink)' },
  { tag: [t.deleted, t.invalid], color: 'var(--red)' }
])

/** Loads the grammar for a file name once the editor is on screen. */
function language(path: string): Extension {
  const name = path.split('/').at(-1)!
  const found = LanguageDescription.matchFilename(languages, name)
  if (!found) return []
  if (found.support) return found.support
  const slot = new Compartment()
  return [
    slot.of([]),
    ViewPlugin.define((view) => {
      let live = true
      void found.load().then(
        (support) => {
          if (live) view.dispatch({ effects: slot.reconfigure(support) })
        },
        () => {}
      )
      return { destroy: () => void (live = false) }
    })
  ]
}

const wrap = new Compartment()
let wrapped = false
export function toggleWrap(view: EditorView) {
  wrapped = !wrapped
  view.dispatch({ effects: wrap.reconfigure(wrapped ? EditorView.lineWrapping : []) })
}

/** What the editor and the diffs have in common. */
export const viewerExtensions = (path: string, whitespace = false, review = false): Extension => [
  review ? [] : lineNumbers(),
  highlightSpecialChars(),
  drawSelection(),
  syntaxHighlighting(colors, { fallback: true }),
  bracketMatching(),
  search({ top: true }),
  review ? [] : wrap.of(wrapped ? EditorView.lineWrapping : []),
  whitespace ? highlightWhitespace() : [],
  language(path)
]

export function editorExtensions({
  path,
  readOnly,
  lineBreak
}: {
  path: string
  readOnly: boolean
  lineBreak: string | undefined
}): Extension {
  return [
    viewerExtensions(path),
    lineBreak ? EditorState.lineSeparator.of(lineBreak) : [],
    EditorState.readOnly.of(readOnly),
    EditorState.allowMultipleSelections.of(true),
    indentUnit.of('  '),
    history(),
    foldGutter(),
    indentOnInput(),
    closeBrackets(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    highlightSelectionMatches(),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      indentWithTab
    ])
  ]
}
