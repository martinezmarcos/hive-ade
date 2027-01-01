import { z } from 'zod'
import { AGENT_IDS } from './models'
import { VOICE_LANGUAGE_IDS } from './voice'

/**
 * Every user setting, with its default and limits. An invalid stored value falls back to its
 * default alone, so one bad field never resets the rest.
 */

const num = (min: number, max: number, fallback: number) => z.number().min(min).max(max).catch(fallback)
const bool = (fallback: boolean) => z.boolean().catch(fallback)
const text = (fallback: string) => z.string().max(4096).catch(fallback)
const pick = <const T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z.enum(values).catch(fallback as never)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)

const section = <T extends z.ZodRawShape>(shape: T) =>
  z.preprocess((v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}), z.object(shape))

const agentSettings = section({
  enabled: bool(true),
  /** Empty uses the CLI found on PATH. */
  command: text(''),
  args: z.array(z.string()).catch([]),
  env: z.record(z.string(), z.string()).catch({}),
  /** `full-access` skips the agent's own permission prompts. Off unless the user opts in. */
  permissions: pick(['ask', 'full-access'], 'ask'),
  /** The whole command line when another agent opens this one, in place of the command, arguments and permissions above. Empty uses those. */
  calledAs: z.array(z.string()).catch([])
})

export const settingsSchema = section({
  appearance: section({
    theme: pick(['system', 'dark', 'light'], 'dark'),
    accent: color.catch('#4c9df8'),
    /** Tint of the window surfaces. Saturation 0 is neutral grey. */
    tintHue: num(0, 360, 240),
    tintSaturation: num(0, 100, 0),
    /** `solid` is the fallback when the compositor cannot blur. Changing it needs a restart. */
    material: pick(['glass', 'solid'], 'glass'),
    /** What glass shows where `system.blursWindows`. The wallpaper elsewhere, and while Windows has transparency off. Applies at once. */
    glassShows: pick(['wallpaper', 'windows'], 'windows'),
    surfaceOpacity: num(0.15, 1, 0.8),
    panelOpacity: num(0, 1, 0.4),
    /** Not used since dialogs show the glass of the window. Kept for settings files that have it. */
    blur: num(0, 64, 24),
    /** Geist was the default until it stopped being bundled, and settings files store defaults. */
    uiFont: text('SF Pro Text').transform((font) => (font === 'Geist' ? 'SF Pro Text' : font)),
    uiFontSize: num(11, 18, 13),
    density: pick(['compact', 'comfortable'], 'comfortable'),
    reduceEffects: bool(false)
  }),
  terminal: section({
    fontFamily: text('JetBrainsMono NF'),
    fontSize: num(8, 32, 14),
    lineHeight: num(1, 2, 1.2),
    theme: text('hive-dark'),
    cursorStyle: pick(['block', 'bar', 'underline'], 'block'),
    cursorBlink: bool(false),
    backgroundOpacity: num(0, 1, 0),
    inactivePaneOpacity: num(0.3, 1, 0.9),
    padding: num(0, 32, 10),
    scrollback: num(500, 100_000, 5000),
    /** Empty uses the login shell. */
    shell: text(''),
    copyOnSelect: bool(false),
    focusFollowsMouse: bool(false),
    gpu: pick(['auto', 'on', 'off'], 'auto')
  }),
  voice: section({
    language: pick(VOICE_LANGUAGE_IDS, 'en'),
    /** Words dictation should expect. Only for English: in the other languages it does nothing, or puts them where nobody said them. */
    vocabulary: text('')
  }),
  agents: section({
    default: z.enum([...AGENT_IDS, 'none']).catch('claude'),
    claude: agentSettings,
    codex: agentSettings,
    antigravity: agentSettings,
    opencode: agentSettings
  }),
  accounts: section({
    /** What happens to running sessions when the active account changes. */
    onSwitch: pick(['ask', 'restart', 'keep'], 'ask'),
    usageInStatusBar: bool(true),
    usageDisplay: pick(['used', 'remaining'], 'used'),
    usageRefreshMinutes: num(1, 60, 5)
  }),
  git: section({
    /** Empty uses a `.hive-worktrees` folder next to the project. */
    worktreeDir: text(''),
    branchPrefix: text(''),
    changesView: pick(['list', 'tree'], 'list'),
    diffView: pick(['inline', 'side-by-side'], 'inline'),
    showWhitespace: bool(false),
    commitMessageAgent: z.enum([...AGENT_IDS, 'none']).catch('claude')
  }),
  shortcuts: section({
    /** `app` gives Hive its chords inside a terminal; `terminal` leaves plain Ctrl+key to the shell. */
    terminalPriority: pick(['app', 'terminal'], 'app'),
    /** Action id to chords. An empty list unbinds the action. */
    overrides: z.record(z.string(), z.array(z.string())).catch({})
  }),
  notifications: section({
    enabled: bool(true),
    agentDone: bool(true),
    agentNeedsInput: bool(true),
    /** Also about the agents and routines of OpenBot. It has notifications of its own. */
    openbot: bool(true),
    onlyWhenUnfocused: bool(true),
    sound: bool(false)
  }),
  general: section({
    restoreSession: bool(true),
    checkForUpdates: bool(true),
    confirmCloseRunning: bool(true),
    keepAwakeWhileWorking: bool(false),
    showIgnoredFiles: bool(false),
    openIn: z.array(z.object({ name: z.string().min(1), command: z.string().min(1) })).catch([]),
    quickCommands: z
      .array(z.object({ id: z.string(), name: z.string().min(1), command: z.string().min(1) }))
      .catch([])
  })
})

export type Settings = z.infer<typeof settingsSchema>

type DeepPartial<T> = T extends readonly unknown[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T
export type SettingsPatch = DeepPartial<Settings>

export const parseSettings = (input: unknown): Settings => settingsSchema.parse(input ?? {})
export const DEFAULT_SETTINGS: Settings = parseSettings({})

/** Maps the user owns the keys of: a patch replaces them whole, otherwise keys could never be removed. */
const REPLACED_KEYS = new Set(['overrides', 'env'])

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function merge(base: unknown, patch: unknown): unknown {
  if (!isPlain(base) || !isPlain(patch)) return patch
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || key === '__proto__') continue
    out[key] = REPLACED_KEYS.has(key) ? value : merge(base[key], value)
  }
  return out
}

/** Arrays and user-keyed maps (`env`, `overrides`) are replaced; other objects merge. */
export const applySettingsPatch = (current: Settings, patch: SettingsPatch): Settings =>
  parseSettings(merge(current, patch))
