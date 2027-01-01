/** Shortcut catalog and matcher. Defaults follow Orca's (MIT, see NOTICE). */

export type KeyScope = 'global' | 'tabs' | 'terminal' | 'editor' | 'explorer' | 'browser'
export type KeyPlatform = 'linux' | 'darwin' | 'win32'

type Definition = {
  title: string
  scope: KeyScope
  /** `Mod` is Cmd on macOS and Ctrl elsewhere. */
  keys: readonly string[]
  mac?: readonly string[]
  /** One row covers digits 1 to 9. */
  digits?: true
}

export const KEYBINDINGS = {
  'palette.open': { title: 'Search everything', scope: 'global', keys: ['Mod+K'] },
  'file.quickOpen': { title: 'Go to file', scope: 'global', keys: ['Mod+P'] },
  'app.settings': { title: 'Open settings', scope: 'global', keys: ['Mod+Comma'] },
  'sidebar.left': { title: 'Toggle left sidebar', scope: 'global', keys: ['Mod+B'] },
  'sidebar.right': { title: 'Toggle right sidebar', scope: 'global', keys: ['Mod+L'] },
  'sidebar.explorer': { title: 'Show explorer', scope: 'global', keys: ['Mod+Shift+E'] },
  'sidebar.search': { title: 'Show search', scope: 'global', keys: ['Mod+Shift+F'] },
  'sidebar.git': { title: 'Show source control', scope: 'global', keys: ['Mod+Shift+G'] },
  'review.open': { title: 'Review changes', scope: 'global', keys: ['Mod+Shift+R'] },
  'browser.open': { title: 'Open browser', scope: 'global', keys: ['Mod+Shift+L'] },
  'inbox.open': { title: 'Open inbox', scope: 'global', keys: ['Mod+Shift+I'] },
  'board.open': { title: 'Open board', scope: 'global', keys: ['Mod+Shift+B'] },
  'automations.open': { title: 'Open automations', scope: 'global', keys: ['Mod+Shift+U'] },
  'harnesses.open': { title: 'Open bots', scope: 'global', keys: ['Mod+Shift+J'] },
  'accounts.open': { title: 'Open accounts', scope: 'global', keys: ['Mod+Shift+O'] },
  'stats.open': { title: 'Open stats', scope: 'global', keys: ['Mod+Shift+S'] },
  'sidebar.focusList': { title: 'Focus worktree list', scope: 'global', keys: ['Mod+Shift+0'] },
  'projects.toggleCollapse': { title: 'Collapse or expand all projects', scope: 'global', keys: ['Mod+Shift+H'], mac: ['Mod+Alt+P'] },
  'zoom.in': { title: 'Zoom in', scope: 'global', keys: ['Mod+Equal', 'Mod+Shift+Plus', 'Mod+NumpadAdd'] },
  'zoom.out': { title: 'Zoom out', scope: 'global', keys: ['Mod+Minus', 'Mod+NumpadSubtract'] },
  'zoom.reset': { title: 'Reset zoom', scope: 'global', keys: ['Mod+0'] },

  'worktree.create': { title: 'Create worktree', scope: 'global', keys: ['Mod+N', 'Mod+Shift+N'] },
  'worktree.rename': { title: 'Rename worktree', scope: 'global', keys: [], mac: ['Mod+Alt+R'] },
  'worktree.delete': { title: 'Delete worktree', scope: 'global', keys: ['Mod+Shift+Backspace'] },
  'worktree.previous': { title: 'Previous worktree', scope: 'global', keys: ['Mod+Shift+ArrowUp'] },
  'worktree.next': { title: 'Next worktree', scope: 'global', keys: ['Mod+Shift+ArrowDown'] },
  'worktree.back': { title: 'Worktree history back', scope: 'global', keys: ['Mod+Alt+ArrowLeft', 'Mod+Alt+Minus'], mac: ['Mod+Alt+ArrowLeft'] },
  'worktree.forward': { title: 'Worktree history forward', scope: 'global', keys: ['Mod+Alt+ArrowRight', 'Mod+Alt+Equal'], mac: ['Mod+Alt+ArrowRight'] },
  'worktree.select': { title: 'Select worktree 1-9', scope: 'global', keys: ['Mod+1'], digits: true },

  'tab.newTerminal': { title: 'New terminal', scope: 'tabs', keys: ['Mod+T'] },
  'tab.newAgent': { title: 'New agent (default)', scope: 'tabs', keys: [], mac: ['Mod+Alt+T'] },
  'tab.close': { title: 'Close tab', scope: 'tabs', keys: ['Mod+W'] },
  'tab.reopen': { title: 'Reopen closed tab', scope: 'tabs', keys: ['Mod+Shift+T'] },
  'tab.rename': { title: 'Rename tab', scope: 'tabs', keys: [], mac: ['Mod+R'] },
  'tab.next': { title: 'Next tab', scope: 'tabs', keys: ['Mod+Shift+BracketRight'] },
  'tab.previous': { title: 'Previous tab', scope: 'tabs', keys: ['Mod+Shift+BracketLeft'] },
  'tab.recent': { title: 'Previous recent tab', scope: 'tabs', keys: ['Ctrl+Tab'] },
  'tab.nextTerminal': { title: 'Next terminal tab', scope: 'tabs', keys: ['Ctrl+PageDown'] },
  'tab.previousTerminal': { title: 'Previous terminal tab', scope: 'tabs', keys: ['Ctrl+PageUp'] },
  /** Not only in a terminal, so it also ends from where the user went meanwhile. */
  'terminal.dictate': { title: 'Dictate to terminal', scope: 'tabs', keys: ['Mod+Shift+M'] },
  'tab.select': { title: 'Select tab 1-9', scope: 'tabs', keys: ['Alt+1'], mac: ['Ctrl+1'], digits: true },

  /** Closes the pane, or the tab when it is the last one. */
  'terminal.closePane': { title: 'Close pane', scope: 'terminal', keys: ['Mod+W'] },
  'terminal.splitRight': { title: 'Split right', scope: 'terminal', keys: ['Mod+Shift+D'], mac: ['Mod+D'] },
  'terminal.splitDown': { title: 'Split down', scope: 'terminal', keys: ['Alt+Shift+D'], mac: ['Mod+Shift+D'] },
  'terminal.nextPane': { title: 'Focus next pane', scope: 'terminal', keys: ['Mod+BracketRight'] },
  'terminal.previousPane': { title: 'Focus previous pane', scope: 'terminal', keys: ['Mod+BracketLeft'] },
  'terminal.expandPane': { title: 'Expand or restore pane', scope: 'terminal', keys: ['Mod+Shift+Enter'] },
  'terminal.equalizePanes': { title: 'Equalize panes', scope: 'terminal', keys: [] },
  'terminal.search': { title: 'Search in terminal', scope: 'terminal', keys: ['Mod+F'] },
  'terminal.clear': { title: 'Clear terminal', scope: 'terminal', keys: [] },
  /** Without a selection the handler must let the key through, so Ctrl+C still interrupts. */
  'terminal.copy': { title: 'Copy selection', scope: 'terminal', keys: ['Ctrl+Shift+C', 'Ctrl+C'], mac: ['Mod+C'] },
  'terminal.paste': { title: 'Paste', scope: 'terminal', keys: ['Ctrl+V', 'Ctrl+Shift+V', 'Shift+Insert'], mac: ['Mod+V'] },
  'terminal.selectAll': { title: 'Select all', scope: 'terminal', keys: ['Ctrl+Shift+A'], mac: ['Mod+A'] },

  'editor.save': { title: 'Save file', scope: 'editor', keys: ['Mod+S'] },
  'editor.find': { title: 'Find in file', scope: 'editor', keys: ['Mod+F'] },
  'editor.replace': { title: 'Replace in file', scope: 'editor', keys: ['Mod+H'], mac: ['Mod+Alt+F'] },
  'editor.toggleWrap': { title: 'Toggle word wrap', scope: 'editor', keys: ['Alt+Z'] },
  'editor.nextChange': { title: 'Next change', scope: 'editor', keys: ['F7'] },
  'editor.previousChange': { title: 'Previous change', scope: 'editor', keys: ['Shift+F7'] },

  'explorer.delete': { title: 'Delete file', scope: 'explorer', keys: ['Delete'], mac: ['Mod+Backspace', 'Delete'] },
  'explorer.copyPath': { title: 'Copy path', scope: 'explorer', keys: ['Alt+Shift+C'], mac: ['Mod+Alt+C'] },
  'explorer.copyRelativePath': { title: 'Copy relative path', scope: 'explorer', keys: ['Mod+Alt+Shift+C'] },
  'explorer.toggleHidden': { title: 'Toggle hidden files', scope: 'explorer', keys: ['Mod+Shift+Period'] },

  /** While a page or its address bar has the focus. */
  'browser.address': { title: 'Go to address', scope: 'browser', keys: ['Mod+L'] },
  'browser.reload': { title: 'Reload page', scope: 'browser', keys: ['Mod+R', 'F5'] },
  'browser.back': { title: 'Page back', scope: 'browser', keys: ['Alt+ArrowLeft'], mac: ['Mod+Ctrl+ArrowLeft'] },
  'browser.forward': { title: 'Page forward', scope: 'browser', keys: ['Alt+ArrowRight'], mac: ['Mod+Ctrl+ArrowRight'] },
  /** The chord that picks an element in the tools of Chrome and Firefox. */
  'browser.point': { title: 'Point at an element', scope: 'browser', keys: ['Mod+Shift+C'] }
} as const satisfies Record<string, Definition>

export type ActionId = keyof typeof KEYBINDINGS
export const ACTION_IDS = Object.keys(KEYBINDINGS) as ActionId[]
/** Those of `terminal` that are about its pane, so they also work with a page in it. */
const PANE_ACTIONS: ReadonlySet<ActionId> = new Set<ActionId>([
  'terminal.closePane', 'terminal.splitRight', 'terminal.splitDown', 'terminal.nextPane', 'terminal.previousPane', 'terminal.expandPane', 'terminal.equalizePanes'
])

export type KeyOverrides = Record<string, readonly string[]>

/** The part of KeyboardEvent the matcher reads. */
export type KeyInput = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>

type Chord = { ctrl: boolean; meta: boolean; alt: boolean; shift: boolean; key: string }

const PUNCTUATION: Record<string, string> = {
  Comma: ',', Period: '.', Equal: '=', Minus: '-', Plus: '+', BracketLeft: '[', BracketRight: ']', Slash: '/',
  Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`'
}
const NAMED = new Set([
  'Enter', 'Tab', 'Escape', 'Space', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'NumpadAdd', 'NumpadSubtract'
])
const isFunctionKey = (key: string) => /^F([1-9]|1\d|2[0-4])$/.test(key)
const isKeyToken = (key: string) =>
  /^[A-Z0-9]$/.test(key) || isFunctionKey(key) || NAMED.has(key) || Object.hasOwn(PUNCTUATION, key)

/** Null when the text is not a usable chord. Bare typing keys are rejected. */
export function parseChord(text: string, platform: KeyPlatform): Chord | null {
  const parts = text.split('+')
  const key = parts.pop() ?? ''
  const chord: Chord = { ctrl: false, meta: false, alt: false, shift: false, key }
  for (const part of parts) {
    if (part === 'Mod') chord[platform === 'darwin' ? 'meta' : 'ctrl'] = true
    else if (part === 'Ctrl') chord.ctrl = true
    else if (part === 'Meta') chord.meta = true
    else if (part === 'Alt') chord.alt = true
    else if (part === 'Shift') chord.shift = true
    else return null
  }
  if (!isKeyToken(key)) return null
  const safeAlone = isFunctionKey(key) || key === 'Delete' || key === 'Insert'
  return chord.ctrl || chord.meta || chord.alt || safeAlone ? chord : null
}

/**
 * Letters follow the layout (so Dvorak and AZERTY work) and fall back to the physical key on
 * non-Latin layouts. Digits and punctuation also match physically, because `[` or `1` may need
 * Shift or AltGr on layouts such as Spanish.
 */
function keyMatches(key: string, input: KeyInput): boolean {
  if (/^[A-Z]$/.test(key)) {
    return /^[a-z]$/i.test(input.key) ? input.key.toUpperCase() === key : input.code === `Key${key}`
  }
  if (/^[0-9]$/.test(key)) return input.code === `Digit${key}` || input.code === `Numpad${key}`
  if (key === 'Space') return input.code === 'Space'
  if (key.startsWith('Numpad')) return input.code === key
  if (Object.hasOwn(PUNCTUATION, key)) return input.code === key || input.key === PUNCTUATION[key]
  return input.key === key
}

/**
 * The chord a key press stands for, to record a shortcut. Null while only modifiers are down, and for
 * keys that cannot be a shortcut. The result always passes `parseChord`.
 */
export function chordOf(input: KeyInput, platform: KeyPlatform): string | null {
  const punctuation = Object.keys(PUNCTUATION).find((name) => input.code === name)
  const key =
    /^[a-z]$/i.test(input.key) ? input.key.toUpperCase()
    : /^(?:Digit|Numpad)([0-9])$/.exec(input.code)?.[1]
    ?? punctuation
    ?? (NAMED.has(input.code) ? input.code : NAMED.has(input.key) || isFunctionKey(input.key) ? input.key : null)
    ?? /^Key([A-Z])$/.exec(input.code)?.[1]
  if (!key) return null
  const mac = platform === 'darwin'
  const text = [
    (mac ? input.metaKey : input.ctrlKey) && 'Mod', mac && input.ctrlKey && 'Ctrl', !mac && input.metaKey && 'Meta',
    input.altKey && 'Alt', input.shiftKey && 'Shift', key
  ].filter(Boolean).join('+')
  return parseChord(text, platform) && text
}

const modifiersMatch = (chord: Chord, input: KeyInput) =>
  chord.ctrl === input.ctrlKey && chord.meta === input.metaKey && chord.alt === input.altKey && chord.shift === input.shiftKey

export function bindingsFor(action: ActionId, platform: KeyPlatform, overrides: KeyOverrides = {}): readonly string[] {
  if (Object.hasOwn(overrides, action)) return overrides[action] ?? []
  const definition: Definition = KEYBINDINGS[action]
  return platform === 'darwin' && definition.mac ? definition.mac : definition.keys
}

export type MatchContext = {
  platform: KeyPlatform
  /** What has focus. `app` is anything that is not one of the others. */
  focus: 'app' | 'terminal' | 'editor' | 'explorer' | 'browser'
  overrides: KeyOverrides
  terminalPriority: 'app' | 'terminal'
}

export type KeyMatch = { action: ActionId; /** 1 to 9 for digit actions. */ digit: number | null }

/** The focused area wins over its pane, and that over tabs and global, so Ctrl+W closes a pane before a tab. */
export function matchKey(input: KeyInput, context: MatchContext): KeyMatch | null {
  const { platform, focus } = context
  // Plain Ctrl+key is what shells and TUIs use. Chords with a second modifier stay with the app.
  const leaveToShell =
    focus === 'terminal' &&
    context.terminalPriority === 'terminal' &&
    input.ctrlKey && !input.shiftKey && !input.altKey && !input.metaKey

  let fallback: KeyMatch | null = null
  let ofPane: KeyMatch | null = null
  for (const action of ACTION_IDS) {
    const definition: Definition = KEYBINDINGS[action]
    const focused = definition.scope === focus
    const shared = definition.scope === 'global' || definition.scope === 'tabs'
    const pane = focus === 'browser' && PANE_ACTIONS.has(action)
    if (!focused && !shared && !pane) continue
    if (leaveToShell && action !== 'terminal.copy' && action !== 'terminal.paste') continue

    for (const text of bindingsFor(action, platform, context.overrides)) {
      const chord = parseChord(text, platform)
      if (!chord || !modifiersMatch(chord, input)) continue
      let digit: number | null = null
      if (definition.digits && /^[1-9]$/.test(chord.key)) {
        digit = Number(/^(?:Digit|Numpad)([1-9])$/.exec(input.code)?.[1] ?? 0) || null
        if (digit === null) continue
      } else if (!keyMatches(chord.key, input)) continue
      if (focused) return { action, digit }
      if (pane) ofPane ??= { action, digit }
      else fallback ??= { action, digit }
      break
    }
  }
  return ofPane ?? fallback
}

const SYMBOLS: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', NumpadAdd: 'Num +', NumpadSubtract: 'Num -', ...PUNCTUATION
}

/** For tooltips and the shortcut editor, e.g. `Ctrl+Shift+]`. */
export function formatChord(text: string, platform: KeyPlatform): string {
  const mac = platform === 'darwin'
  const names: Record<string, string> = mac
    ? { Mod: '⌘', Meta: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }
    : { Mod: 'Ctrl', Meta: 'Super' }
  return text.split('+').map((part) => names[part] ?? SYMBOLS[part] ?? part).join(mac ? '' : '+')
}

export type KeyConflict = { chord: string; actions: ActionId[] }

/** Actions that share a chord within reach of each other. Focused scopes may shadow `tabs` and `global` on purpose. */
export function findConflicts(platform: KeyPlatform, overrides: KeyOverrides = {}): KeyConflict[] {
  const seen = new Map<string, { chord: string; actions: ActionId[] }>()
  for (const action of ACTION_IDS) {
    const { scope } = KEYBINDINGS[action]
    const reaches = [scope === 'tabs' ? 'global' : scope, ...(PANE_ACTIONS.has(action) ? ['browser'] : [])]
    for (const chord of new Set(bindingsFor(action, platform, overrides))) {
      const parsed = parseChord(chord, platform)
      if (!parsed) continue
      for (const reach of reaches) {
        const id = `${reach}:${JSON.stringify(parsed)}`
        const entry = seen.get(id) ?? { chord, actions: [] }
        entry.actions.push(action)
        seen.set(id, entry)
      }
    }
  }
  // Two of the pane clash in a terminal too, and once is enough.
  for (const [id, { actions }] of seen) if (id.startsWith('browser:') && actions.every((action) => PANE_ACTIONS.has(action))) seen.delete(id)
  return [...seen.values()].filter((entry) => entry.actions.length > 1)
}
