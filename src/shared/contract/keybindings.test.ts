import { describe, expect, it } from 'vitest'
import { ACTION_IDS, bindingsFor, chordOf, findConflicts, formatChord, matchKey, parseChord, type KeyInput, type MatchContext } from './keybindings'

const press = (key: string, code: string, mods = ''): KeyInput => ({
  key, code,
  ctrlKey: mods.includes('C'), altKey: mods.includes('A'), shiftKey: mods.includes('S'), metaKey: mods.includes('M')
})
const context = (over: Partial<MatchContext> = {}): MatchContext => ({
  platform: 'linux', focus: 'app', overrides: {}, terminalPriority: 'app', ...over
})

describe('keybindings', () => {
  it('ships only valid defaults without accidental conflicts', () => {
    for (const platform of ['linux', 'darwin', 'win32'] as const) {
      for (const action of ACTION_IDS) {
        for (const chord of bindingsFor(action, platform)) expect(parseChord(chord, platform), `${action} ${chord}`).not.toBeNull()
      }
      expect(findConflicts(platform)).toEqual([])
    }
  })
  it('closes the pane in a terminal and the tab elsewhere', () => {
    const key = press('w', 'KeyW', 'C')
    expect(matchKey(key, context({ focus: 'terminal' }))?.action).toBe('terminal.closePane')
    expect(matchKey(key, context())?.action).toBe('tab.close')
  })
  it('gives a page its own keys, and keeps those of Hive', () => {
    const browser = context({ focus: 'browser' })
    expect(matchKey(press('l', 'KeyL', 'C'), browser)?.action).toBe('browser.address')
    expect(matchKey(press('l', 'KeyL', 'C'), context())?.action).toBe('sidebar.right')
    expect(matchKey(press('r', 'KeyR', 'M'), { ...browser, platform: 'darwin' })?.action).toBe('browser.reload')
    expect(matchKey(press('F5', 'F5'), context())).toBeNull()
    expect(matchKey(press('k', 'KeyK', 'C'), browser)?.action).toBe('palette.open')
    expect(matchKey(press('L', 'KeyL', 'CS'), context({ focus: 'terminal' }))?.action).toBe('browser.open')
    for (const key of ['c', 'v', 'x', 'a', 'f', 'z']) {
      expect(matchKey(press(key, `Key${key.toUpperCase()}`, 'C'), browser), key).toBeNull()
      expect(matchKey(press(key, `Key${key.toUpperCase()}`, 'M'), { ...browser, platform: 'darwin' }), `mac ${key}`).toBeNull()
    }
  })
  it('works on the pane from a page, where nothing else of a terminal does', () => {
    const browser = context({ focus: 'browser' })
    for (const [input, action] of [
      [press('w', 'KeyW', 'C'), 'terminal.closePane'], [press('D', 'KeyD', 'CS'), 'terminal.splitRight'], [press('D', 'KeyD', 'AS'), 'terminal.splitDown'],
      [press(']', 'BracketRight', 'C'), 'terminal.nextPane'], [press('[', 'BracketLeft', 'C'), 'terminal.previousPane'], [press('Enter', 'Enter', 'CS'), 'terminal.expandPane']
    ] as const) expect(matchKey(input, browser)?.action).toBe(action)
    const mac = { ...browser, platform: 'darwin' } as const
    expect(matchKey(press('[', 'BracketLeft', 'M'), mac)?.action).toBe('terminal.previousPane')
    expect(matchKey(press('ArrowLeft', 'ArrowLeft', 'MC'), mac)?.action).toBe('browser.back')
    const overrides = { 'terminal.equalizePanes': ['Mod+E'], 'terminal.clear': ['Mod+Y'] }
    expect(matchKey(press('e', 'KeyE', 'C'), { ...browser, overrides })?.action).toBe('terminal.equalizePanes')
    expect(matchKey(press('y', 'KeyY', 'C'), { ...browser, overrides })).toBeNull()
    // Outside both, the tab.
    expect(matchKey(press('w', 'KeyW', 'C'), context({ focus: 'editor' }))?.action).toBe('tab.close')
  })
  it('reports keys of the pane that clash with those of a page, and each clash once', () => {
    expect(findConflicts('linux', { 'terminal.equalizePanes': ['Mod+R'] })).toEqual([{ chord: 'Mod+R', actions: ['terminal.equalizePanes', 'browser.reload'] }])
    expect(findConflicts('linux', { 'terminal.equalizePanes': ['Mod+BracketLeft'] })).toEqual([{ chord: 'Mod+BracketLeft', actions: ['terminal.previousPane', 'terminal.equalizePanes'] }])
  })
  it('matches brackets and digits on a Spanish layout', () => {
    expect(matchKey(press('Dead', 'BracketLeft', 'C'), context({ focus: 'terminal' }))?.action).toBe('terminal.previousPane')
    expect(matchKey(press('3', 'Digit3', 'A'), context())).toEqual({ action: 'tab.select', digit: 3 })
  })
  it('follows the layout for letters and the physical key on non-Latin layouts', () => {
    expect(matchKey(press('k', 'KeyV', 'C'), context())?.action).toBe('palette.open')
    expect(matchKey(press('л', 'KeyK', 'C'), context())?.action).toBe('palette.open')
  })
  it('leaves plain Ctrl keys to the shell with terminal priority', () => {
    const shell = context({ focus: 'terminal', terminalPriority: 'terminal' })
    expect(matchKey(press('k', 'KeyK', 'C'), shell)).toBeNull()
    expect(matchKey(press('D', 'KeyD', 'CS'), shell)?.action).toBe('terminal.splitRight')
    expect(matchKey(press('v', 'KeyV', 'C'), shell)?.action).toBe('terminal.paste')
  })
  it('applies overrides, including unbinding, and reports new conflicts', () => {
    const overrides = { 'palette.open': [], 'sidebar.left': ['Mod+P'] }
    expect(matchKey(press('k', 'KeyK', 'C'), context({ overrides }))).toBeNull()
    expect(findConflicts('linux', overrides)).toEqual([{ chord: 'Mod+P', actions: ['file.quickOpen', 'sidebar.left'] }])
  })
  it('records what was pressed as a chord that matches the same press', () => {
    const presses: [KeyInput, string | null][] = [
      [press('k', 'KeyK', 'C'), 'Mod+K'], [press('D', 'KeyD', 'CS'), 'Mod+Shift+D'], [press('Dead', 'BracketLeft', 'C'), 'Mod+BracketLeft'],
      [press('#', 'Digit3', 'CA'), 'Mod+Alt+3'], [press('л', 'KeyK', 'C'), 'Mod+K'], [press(' ', 'Space', 'C'), 'Mod+Space'], [press('F7', 'F7', 'S'), 'Shift+F7'],
      [press('+', 'NumpadAdd', 'C'), 'Mod+NumpadAdd'], [press('Control', 'ControlLeft', 'C'), null], [press('a', 'KeyA'), null], [press('Enter', 'Enter'), null]
    ]
    for (const [input, chord] of presses) {
      expect(chordOf(input, 'linux')).toBe(chord)
      if (chord) expect(matchKey(input, context({ overrides: Object.fromEntries(ACTION_IDS.map((id) => [id, id === 'zoom.in' ? [chord] : []])) }))?.action).toBe('zoom.in')
    }
    expect(chordOf(press('k', 'KeyK', 'MC'), 'darwin')).toBe('Mod+Ctrl+K')
  })
  it('rejects plain typing keys and formats per platform', () => {
    expect(parseChord('A', 'linux')).toBeNull()
    expect(parseChord('Shift+A', 'linux')).toBeNull()
    expect(formatChord('Mod+Shift+BracketRight', 'linux')).toBe('Ctrl+Shift+]')
    expect(formatChord('Mod+K', 'darwin')).toBe('⌘K')
  })
})
