import { expect, it, vi } from 'vitest'
import type { UpdateState } from '@shared/contract'
import { Updates, type Installer } from './updates'

function start(over: Partial<Installer> = {}, automatic = true) {
  const installer = {
    find: vi.fn(async () => '0.2.0' as string | null),
    download: vi.fn(async (onProgress: (percent: number) => void) => [1.2, 1.9, 60].forEach(onProgress)),
    install: vi.fn(async () => {}),
    ...over
  }
  const states: UpdateState[] = []
  const updates = new Updates({ installer, automatic: () => automatic, emit: (_event, state) => void states.push(state as UpdateState) })
  return { updates, api: updates.api, installer, states }
}

it('goes from finding a version to installing it, and says how far it is', async () => {
  const { api, installer, states } = start()
  await expect(api.download()).rejects.toMatchObject({ code: 'invalid' })
  await api.check()
  await api.download()
  await expect(api.get()).resolves.toMatchObject({ phase: 'ready', version: '0.2.0' })
  expect(states.map((s) => [s.phase, s.percent])).toEqual([
    ['available', null], ['downloading', 0], ['downloading', 1], ['downloading', 60], ['ready', null]
  ])
  // Looking again must not throw away what is ready, nor download it twice.
  await api.check()
  await api.download()
  expect(installer.find).toHaveBeenCalledTimes(1)
  expect(installer.download).toHaveBeenCalledTimes(1)
  await api.install()
  expect(installer.install).toHaveBeenCalledOnce()
})
it('can be tried again after a failed download or a cancelled password', async () => {
  const { api } = start({ download: vi.fn().mockRejectedValueOnce(new Error('cut')).mockResolvedValue(undefined), install: vi.fn().mockRejectedValue(new Error('no')) })
  await api.check()
  await expect(api.download()).rejects.toMatchObject({ code: 'network' })
  expect(await api.get()).toMatchObject({ phase: 'available', percent: null })
  await api.download()
  await expect(api.install()).rejects.toMatchObject({ code: 'internal' })
  expect((await api.get()).phase).toBe('ready')
})
it('looks by itself only when asked to, and stays quiet without a connection', async () => {
  const off = start({}, false)
  off.updates.start()
  expect(off.installer.find).not.toHaveBeenCalled()
  off.updates.dispose()
  const offline = start({ find: vi.fn().mockRejectedValue(new Error('offline')) })
  offline.updates.start()
  await vi.waitFor(() => expect(offline.installer.find).toHaveBeenCalled())
  expect(offline.states).toEqual([])
  await expect(offline.api.check()).rejects.toMatchObject({ code: 'network' })
  offline.updates.dispose()
})
