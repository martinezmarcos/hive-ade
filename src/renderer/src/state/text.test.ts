import { EditorState } from '@codemirror/state'
import { expect, it } from 'vitest'
import { lineBreakOf } from './text'

it('saves every kind of line break as it was', () => {
  for (const text of ['a\nb\n', 'a\r\nb\r\n', 'a\r\nb\nc', '\n\r\n', 'a\rb', 'a\r', '']) {
    const lineBreak = lineBreakOf(text)
    const state = EditorState.create({ doc: text, extensions: lineBreak ? EditorState.lineSeparator.of(lineBreak) : [] })
    expect(state.sliceDoc()).toBe(text)
  }
})
