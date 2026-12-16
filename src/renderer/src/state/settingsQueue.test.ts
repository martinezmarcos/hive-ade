import { expect, it, vi } from 'vitest'
import { applySettingsPatch, DEFAULT_SETTINGS, type Settings, type SettingsPatch } from '@shared/contract'
import { settingsQueue } from './settingsQueue'

it('serializes saves and keeps newer slider previews over earlier replies and events', async () => {
  let saved = DEFAULT_SETTINGS
  let shown = saved
  const finish: (() => void)[] = []
  const update = vi.fn(
    (patch: SettingsPatch) =>
      new Promise<Settings>((resolve) =>
        finish.push(() => {
          saved = applySettingsPatch(saved, patch)
          queue.receive(saved)
          resolve(saved)
        })
      )
  )
  const queue = settingsQueue(
    { update, get: async () => saved, reset: vi.fn() },
    (s) => {
      shown = s
    },
    vi.fn()
  )
  const first = queue.update({ appearance: { blur: 3 } })
  for (const blur of [4, 5, 6]) await queue.update({ appearance: { blur } }, 'blur')
  expect(update).toHaveBeenCalledTimes(1)
  expect(shown.appearance.blur).toBe(6)
  const drained = queue.flush()
  finish.shift()!()
  await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2))
  expect(shown.appearance.blur).toBe(6)
  finish.shift()!()
  await Promise.all([first, drained])
  expect(saved.appearance.blur).toBe(6)
})
it('recovers from a failed write and resets after a pending edit', async () => {
  let shown = DEFAULT_SETTINGS
  const report = vi.fn()
  const api = {
    get: async () => shown,
    update: vi
      .fn()
      .mockRejectedValueOnce(new Error('disk full'))
      .mockResolvedValueOnce(applySettingsPatch(DEFAULT_SETTINGS, { terminal: { fontSize: 20 } })),
    reset: vi.fn().mockResolvedValue(DEFAULT_SETTINGS)
  }
  const queue = settingsQueue(
    api,
    (s) => {
      shown = s
    },
    report
  )
  await queue.update({ appearance: { theme: 'light' } })
  expect(report).toHaveBeenCalledOnce()
  expect(shown).toEqual(DEFAULT_SETTINGS)
  await queue.update({ terminal: { fontSize: 20 } }, 'font')
  await queue.reset('terminal')
  expect(api.reset).toHaveBeenCalledWith('terminal')
  expect(shown).toEqual(DEFAULT_SETTINGS)
})

it('saves the last slider value after a pause without waiting for release', async () => {
  vi.useFakeTimers()
  try {
    const api = { get: vi.fn(), reset: vi.fn(), update: vi.fn(async (patch: SettingsPatch) => applySettingsPatch(DEFAULT_SETTINGS, patch)) }
    const queue = settingsQueue(api, vi.fn(), vi.fn())
    await queue.update({ appearance: { blur: 8 } }, 'blur')
    await vi.advanceTimersByTimeAsync(100)
    await queue.update({ appearance: { blur: 12 } }, 'blur')
    await vi.advanceTimersByTimeAsync(100)
    expect(api.update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(api.update).toHaveBeenCalledExactlyOnceWith({ appearance: { blur: 12 } })
  } finally {
    vi.useRealTimers()
  }
})
