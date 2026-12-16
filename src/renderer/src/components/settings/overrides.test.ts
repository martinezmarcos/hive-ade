import { expect, it } from 'vitest'
import { bindingsFor, findConflicts } from '@shared/contract'
import { withChords } from './overrides'
it('removes default-equivalent bindings in any order, preserves other actions and allows unbinding', () => {
  const initial = { 'zoom.in': [], 'tab.rename': [] }
  expect(withChords(initial, 'zoom.in', [...bindingsFor('zoom.in', 'linux')].reverse(), 'linux')).toEqual({
    'tab.rename': []
  })
  expect(withChords({}, 'tab.close', [], 'linux')).toEqual({ 'tab.close': [] })
  expect(withChords({}, 'palette.open', ['Ctrl+K', 'Mod+K'], 'linux')).toEqual({})
})
it('keeps conflicting overrides while allowing terminal chords to shadow global ones', () => {
  const overrides = withChords({}, 'sidebar.left', ['Mod+P'], 'linux')
  expect(findConflicts('linux', withChords(overrides, 'terminal.copy', ['Mod+P'], 'linux'))).toEqual([
    { chord: 'Mod+P', actions: ['file.quickOpen', 'sidebar.left'] }
  ])
})
