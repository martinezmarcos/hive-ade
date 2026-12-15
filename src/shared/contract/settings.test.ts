import { expect, it } from 'vitest'
import { applySettingsPatch, DEFAULT_SETTINGS, parseSettings } from './settings'

it('keeps good fields when others are invalid', () => {
  const parsed = parseSettings({ terminal: { fontSize: 900, scrollback: 9000 }, appearance: 'broken', agents: { claude: null } })
  expect(parsed.terminal).toMatchObject({ fontSize: 14, scrollback: 9000 })
  expect(parsed.appearance).toEqual(DEFAULT_SETTINGS.appearance)
  expect(parsed.agents.claude.permissions).toBe('ask')
})
it('merges a patch without touching siblings or the input', () => {
  const next = applySettingsPatch(DEFAULT_SETTINGS, { appearance: { blur: 10 } })
  expect(next.appearance).toEqual({ ...DEFAULT_SETTINGS.appearance, blur: 10 })
  expect(DEFAULT_SETTINGS.appearance.blur).toBe(24)
})
it('replaces user-keyed maps so entries can be removed', () => {
  const one = applySettingsPatch(DEFAULT_SETTINGS, { shortcuts: { overrides: { 'tab.close': [] } }, agents: { codex: { env: { A: '1' } } } })
  const two = applySettingsPatch(one, { shortcuts: { overrides: {} }, agents: { codex: { env: {} } } })
  expect(two).toEqual(DEFAULT_SETTINGS)
})
